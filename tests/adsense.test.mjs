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
    assert.ok((await serveConfiguredPlacement(placement.id,new Date(),0.8)).requestId);
    assert.ok((await serveConfiguredPlacement(placement.id,new Date(),0.2,false)).requestId);
    await update('campaigns',campaign.id,{status:'paused'});
    assert.equal((await serveConfiguredPlacement(placement.id,new Date(),0.8)).provider,'adsense');
  } finally { await db().close(); }
});

test('website tag renders a Google unit in the page without ONE click or impression tracking', async () => {
  const nodes=[], appended=[], requests=[];
  const slot={dataset:{onePlacement:'google-placement'},appendChild(node){appended.push(node)}};
  const ad={provider:'adsense',client:'ca-pub-1234567890123456',slot:'1234567890',width:300,height:250};
  const window={matchMedia:()=>({matches:false,addEventListener(){}})};
  const document={currentScript:{src:'https://ads.example/ad.js?v=4'},querySelectorAll:()=>[slot],querySelector:()=>null,head:{appendChild(node){appended.push(node)}},createElement(tag){const node={tag,style:{},dataset:{}};nodes.push(node);return node}};
  const context={URL,encodeURIComponent,fetch:async url=>{requests.push(url);return {json:async()=>({ad})}},Image:function(){throw Error('Google ads must not use a ONE impression pixel')},window,document};
  const source=readFileSync(new URL('../public/ad.js',import.meta.url),'utf8');
  vm.runInNewContext(source,context);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(requests.length,1);
  assert.match(requests[0],/tag=4/);
  assert.equal(nodes.find(node=>node.tag==='ins').dataset.adSlot,'1234567890');
  assert.match(nodes.find(node=>node.tag==='script').src,/adsbygoogle\.js/);
  assert.equal(window.adsbygoogle.length,1);
  assert.equal(nodes.some(node=>node.tag==='a'||node.tag==='img'),false);
  vm.runInNewContext(source,context);
  assert.equal(requests.length,1);
});
