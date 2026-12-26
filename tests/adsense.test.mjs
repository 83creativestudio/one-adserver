import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';

process.env.DB_PROVIDER = 'sqlite';
process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), 'one-adsense-test-')), 'test.sqlite');
const { db, create, update } = await import('../src/lib/store.ts');
const { serveConfiguredPlacement } = await import('../src/lib/placement-source.ts');

test('website placements can serve AdSense, ONE banners, or rotate without breaking old tags', async () => {
  try {
    await db().migrate();
    const website = await create('properties', {name:'Publisher',kind:'website',domain:'publisher.example',adsense_client:'ca-pub-1234567890123456'});
    const app = await create('properties', {name:'App',kind:'app'});
    await assert.rejects(create('placements', {name:'Invalid',property_id:app.id,width:300,height:250,source_mode:'adsense',adsense_slot:'1234567890'}), /website/i);
    await assert.rejects(create('placements', {name:'Invalid ID',property_id:website.id,width:300,height:250,source_mode:'adsense',adsense_slot:'bad'}), /ad unit/i);
    const placement = await create('placements', {name:'Square',property_id:website.id,width:300,height:250,source_mode:'adsense',adsense_slot:'1234567890'});
    assert.equal((await serveConfiguredPlacement(placement.id)).provider, 'adsense');
    assert.equal(await serveConfiguredPlacement(placement.id,new Date(),0.5,false), null);
    await assert.rejects(update('properties',website.id,{adsense_client:''}), /placements/i);
    const advertiser = await create('advertisers',{name:'Advertiser'});
    const campaign = await create('campaigns',{name:'Campaign',advertiser_id:advertiser.id,placement_ids:[placement.id]});
    await create('creatives',{name:'Creative',campaign_id:campaign.id,image_url:'https://example.com/banner.png',target_url:'https://example.com/',width:300,height:250});
    await update('placements',placement.id,{source_mode:'rotate',adsense_share:40});
    assert.equal((await serveConfiguredPlacement(placement.id,new Date(),0.2)).provider,'adsense');
    let publisher;
    assert.ok((await serveConfiguredPlacement(placement.id,new Date(),0.8,true,id=>{publisher=id})).requestId);
    assert.equal(publisher,website.adsense_client);
    assert.ok((await serveConfiguredPlacement(placement.id,new Date(),0.2,false)).requestId);
    await update('campaigns',campaign.id,{status:'paused'});
    assert.equal((await serveConfiguredPlacement(placement.id,new Date(),0.8)).provider,'adsense');
  } finally { await db().close(); }
});

test('website tag renders a Google unit in the page without ONE click or impression tracking', async () => {
  const nodes=[], appended=[], requests=[];
  const slot={dataset:{onePlacement:'google-placement'},appendChild(node){appended.push(node)}};
  const ad={provider:'adsense',client:'ca-pub-1234567890123456',slot:'1234567890',width:300,height:250};
  const window={__tcfapi:(_cmd,_v,cb)=>cb({cmpStatus:'loaded',gdprApplies:false},true),matchMedia:()=>({matches:false,addEventListener(){}})};
  const document={currentScript:{src:'https://ads.example/ad.js?v=4'},querySelectorAll:()=>[slot],querySelector:()=>null,head:{appendChild(node){appended.push(node)}},createElement(tag){const node={tag,style:{},dataset:{}};nodes.push(node);return node}};
  const context={URL,encodeURIComponent,fetch:async url=>{requests.push(url);return {json:async()=>({ad})}},Image:function(){throw Error('Google ads must not use a ONE impression pixel')},window,document};
  const source=readFileSync(new URL('../public/ad.js',import.meta.url),'utf8');
  vm.runInNewContext(source,context);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(requests.length,1);
  assert.match(requests[0],/tag=4/);
  assert.equal(nodes.find(node=>node.tag==='ins').dataset.adSlot,'1234567890');
  assert.equal(nodes.find(node=>node.tag==='ins').style.marginLeft,'auto');
  assert.match(nodes.find(node=>node.tag==='script').src,/adsbygoogle\.js/);
  assert.equal(window.adsbygoogle.length,1);
  assert.equal(nodes.some(node=>node.tag==='a'||node.tag==='img'),false);
  vm.runInNewContext(source,context);
  assert.equal(requests.length,1);
});

test('an unfilled Google turn shows a ONE banner and tracks it only after the image loads', async () => {
  const requests=[], pixels=[], observers=[], created=[];
  const slot={dataset:{onePlacement:'rotating-placement'},children:[],appendChild(node){this.children.push(node)}};
  const google={provider:'adsense',client:'ca-pub-1234567890123456',slot:'1234567890',width:300,height:250};
  const banner={provider:'one',name:'Backup',width:300,height:250,imageUrl:'https://ads.example/banner.png',impressionUrl:'https://ads.example/impression',clickUrl:'https://ads.example/click'};
  const window={__tcfapi:(_cmd,_v,cb)=>cb({cmpStatus:'loaded',gdprApplies:false},true),matchMedia:()=>({matches:false,addEventListener(){}})};
  const document={currentScript:{src:'https://ads.example/ad.js?v=4'},querySelectorAll:()=>[slot],querySelector:()=>null,head:{appendChild(){}},createElement(tag){const node={tag,style:{},dataset:{},children:[],appendChild(child){this.children.push(child)},remove(){slot.children=slot.children.filter(child=>child!==this)}};created.push(node);return node}};
  const MutationObserver=class{constructor(callback){this.callback=callback;observers.push(this)}observe(){}disconnect(){}};
  const context={URL,encodeURIComponent,window,document,MutationObserver,Image:function(){return {set src(value){pixels.push(value)}}},fetch:async url=>{requests.push(url);return {json:async()=>({ad:requests.length===1?google:banner})}}};
  vm.runInNewContext(readFileSync(new URL('../public/ad.js',import.meta.url),'utf8'),context);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(requests.length,1);
  const unit=slot.children[0];
  unit.dataset.adStatus='unfilled';
  observers[0].callback();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(requests.length,2);
  assert.doesNotMatch(requests[1],/tag=4/);
  assert.equal(slot.children[0],unit);
  assert.equal(pixels.length,0);
  // The backup image is loaded off-document, then swapped into the slot.
  assert.equal(slot.children.length,1);
  created.find(node=>node.tag==='img').onload();
  assert.equal(slot.children.length,1);
  assert.equal(slot.children[0].tag,'a');
  assert.equal(slot.children[0].children[0].src,banner.imageUrl);
  assert.deepEqual(pixels,[banner.impressionUrl]);
});

test('an unfilled Google-only placement collapses when no ONE banner is available', async () => {
  const observers=[];
  const slot={dataset:{onePlacement:'google-only'},children:[],appendChild(node){this.children.push(node)}};
  const window={__tcfapi:(_cmd,_v,cb)=>cb({cmpStatus:'loaded',gdprApplies:false},true),matchMedia:()=>({matches:false,addEventListener(){}})};
  const document={currentScript:{src:'https://ads.example/ad.js?v=4'},querySelectorAll:()=>[slot],querySelector:()=>null,head:{appendChild(){}},createElement(tag){return {tag,style:{},dataset:{},remove(){slot.children=slot.children.filter(child=>child!==this)}}}};
  const MutationObserver=class{constructor(callback){this.callback=callback;observers.push(this)}observe(){}disconnect(){}};
  let count=0;
  const context={URL,encodeURIComponent,window,document,MutationObserver,fetch:async()=>({json:async()=>({ad:++count===1?{provider:'adsense',client:'ca-pub-1234567890123456',slot:'1234567890',width:300,height:250}:null})})};
  vm.runInNewContext(readFileSync(new URL('../public/ad.js',import.meta.url),'utf8'),context);
  await new Promise(resolve=>setImmediate(resolve));
  slot.children[0].dataset.adStatus='unfilled';
  observers[0].callback();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(count,2);
  assert.equal(slot.hidden,true);
  assert.equal(slot.children.length,0);
});
