import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../public/ad.js',import.meta.url),'utf8');
const client='ca-pub-5345668671303837';
const google={provider:'adsense',client,slot:'1234567890',width:300,height:250};
const yes={cmpStatus:'loaded',eventStatus:'useractioncomplete',gdprApplies:true,tcString:'test',
  purpose:{consents:{1:true}},vendor:{consents:{755:true}}};
const tick=()=>new Promise(resolve=>setImmediate(resolve));

function page(cookie,ad=google){
  const events={},timers=new Set(),requests=[],loaders=[],slots=[];
  let tc;
  const window={
    matchMedia:()=>({matches:true,addEventListener(){}}),
    setTimeout(fn){timers.add(fn);return fn;},
    clearTimeout(fn){timers.delete(fn);},
    ...(cookie ? {getCkyConsent:()=>cookie} : {}),
    __tcfapi(command,version,callback){
      assert.equal(command,'addEventListener');assert.equal(version,2);tc=callback;
    },
  };
  const document={
    currentScript:{src:'https://ads.example/ad.js?v=6',dataset:{oneClient:client}},
    addEventListener(name,fn){events[name]=fn;},
    querySelector:()=>null,querySelectorAll:()=>slots,
    head:{appendChild(node){loaders.push(node);}},
    createElement(tag){return {tag,style:{},dataset:{},appendChild(){},remove(){}};},
  };
  const context={window,document,URL,fetch:async url=>{
    requests.push(url);
    return {json:async()=>({publisher:client,ad:url.includes('tag=4')?ad:null})};
  }};
  vm.runInNewContext(source,context);
  return {loaders,requests,timers,window,
    consent(data,ok=true){tc(data,ok);},
    cookie(value){cookie=value;events.cookieyes_consent_update();},
    async add(){
      const parent={tagName:'DIV',dataset:{},style:{},children:[]};
      const slot={parentElement:parent,dataset:{onePlacement:'id'},style:{},nodes:[],appendChild(n){this.nodes.push(n.tag);}};
      parent.children.push(slot);slots.push(slot);window.__oneAdserverScan();await tick();return slot;
    },
  };
}
const accept={isUserActionCompleted:true,categories:{advertisement:true}};
test('head tag starts CMP before any turn, waits for both choices and never refreshes',async()=>{
  const p=page({isUserActionCompleted:false});
  assert.equal(p.loaders.length,0);
  p.cookie(accept);await tick();
  assert.equal(p.requests.length,0);assert.equal(p.loaders.length,1);
  const slot=await p.add();
  p.consent({...yes,eventStatus:'cmpuishown'});
  assert.deepEqual(slot.nodes,[]);
  p.consent(yes);p.consent(yes);
  assert.deepEqual(slot.nodes,['ins']);assert.equal(p.window.adsbygoogle.length,1);
  assert.equal(p.timers.size,0);
  p.consent({...yes,vendor:{consents:{755:false}}});
  assert.equal((await p.add()).hidden,true);
  assert.equal(p.window.adsbygoogle.length,1);
});
test('CookieYes refusal prevents Google loading, collapses empty dedicated wrapper',async()=>{
  const p=page({...accept,categories:{advertisement:false}});
  const slot=await p.add();
  assert.equal(p.loaders.length,0);assert.equal(slot.hidden,true);
  assert.equal(slot.parentElement.style.display,'none');
  assert.equal(p.requests.length,2);assert.doesNotMatch(p.requests[1],/tag=/);
});
test('no Google unit on missing purpose, restricted vendor, CMP error, loader failure or timeout',async()=>{
  for(const signal of [
    p=>p.consent({...yes,purpose:{consents:{1:false}}}),
    p=>p.consent({...yes,publisher:{restrictions:{1:{755:0}}}}),
    p=>p.consent(null,false),p=>p.loaders[0].onerror(),p=>[...p.timers][0]()
  ]){
    const p=page(accept),slot=await p.add();
    signal(p);await tick();p.consent(yes);
    assert.deepEqual(slot.nodes,[]);assert.equal(slot.hidden,true);
    assert.equal(p.requests.length,2);
  }
});
test('a direct turn can render immediately while Google consent is pending',async()=>{
  const p=page(accept,{provider:'one',imageUrl:'https://ads.example/asset'});
  assert.deepEqual((await p.add()).nodes,['a']);
  assert.equal(p.loaders.length,1);assert.equal(p.window.adsbygoogle,undefined);
});

test('Google CMP alone handles consent, rejection and subsequent rotation',async()=>{
  const p=page();
  assert.equal(p.loaders.length,1);
  const slot=await p.add();
  assert.deepEqual(slot.nodes,[]);
  p.consent({...yes,purpose:{consents:{1:false}}});
  await tick();
  assert.equal(slot.hidden,true);
  assert.doesNotMatch(p.requests[1],/tag=/);
  p.consent(yes);
  assert.deepEqual((await p.add()).nodes,['ins']);
  assert.equal(p.window.adsbygoogle.length,1);
});

test('Socialista queues denied defaults and only reopens Google CMP on request',()=>{
  const php=readFileSync(new URL('../deploy/socialista/mu-plugins/one-shop-placements.php',import.meta.url),'utf8');
  assert.doesNotMatch(php,/data-one-cookieyes/);
  const window={};
  let click,opened=0;
  const footer={addEventListener:(_,fn)=>{click=fn;}};
  const document={getElementById:()=>footer};
  for(const id of ['one-socialista-defaults','one-privacy-control']){
    vm.runInNewContext(php.split('<script id="'+id+'">')[1].split('</script>')[0],{window,document});
  }
  const [command,phase,defaults]=Array.from(window.dataLayer[0]);
  assert.equal(command,'consent');
  assert.equal(phase,'default');
  for(const k of ['ad_storage','ad_personalization','ad_user_data','analytics_storage'])assert.equal(defaults[k],'denied');
  let prevented=false;
  const event={preventDefault(){prevented=true;}};
  click(event);
  assert.equal(prevented,false);
  window.googlefc.showRevocationMessage=()=>opened++;
  window.googlefc.callbackQueue[0].CONSENT_API_READY();
  assert.equal(footer.textContent,'Ρυθμίσεις απορρήτου');
  assert.equal(opened,0);
  click(event);assert.equal(opened,1);assert.equal(prevented,true);
});
