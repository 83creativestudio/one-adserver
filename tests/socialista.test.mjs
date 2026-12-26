import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const php=readFileSync(new URL('../deploy/socialista/mu-plugins/one-socialista-services.php',import.meta.url),'utf8');
const script=id=>php.split('<script id="'+id+'">')[1].split('</script>')[0];

test('Instagram loads only the clicked, trusted embed',()=>{
  let click,frame;
  const document={addEventListener:(_,fn)=>{click=fn;},createElement:()=>({style:{}})};
  vm.runInNewContext(script('one-instagram-control'),{document});
  const press=url=>click({target:{closest:()=>({dataset:{oneInstagram:url},replaceWith:f=>{frame=f;}})}});
  press('https://www.instagram.com.example/p/a/embed/captioned/');
  assert.equal(frame,undefined);
  const url='https://www.instagram.com/reel/DgxwMliCfo5/embed/captioned/';
  press(url);
  assert.equal(frame.src,url);
  assert.equal(frame.referrerPolicy,'no-referrer');
});

test('CF7 fetches reCAPTCHA only on submit, blocks failed checks and renews tokens',async()=>{
  const field={},scripts=[],tokens=[];
  let submit,token='';
  const form={querySelector:s=>s.includes('recaptcha')?field:null,appendChild(){},
    addEventListener:(name,fn,capture)=>{assert.equal(name,'submit');assert.equal(capture,true);submit=fn;}};
  const document={querySelectorAll:()=>[form],head:{appendChild:s=>scripts.push(s)},
    createElement:()=>({appendChild(){},setAttribute(){}})};
  const window={wpcf7:{submit:()=>tokens.push(field.value)}};
  vm.runInNewContext(script('one-form-protection').replace(/<\?php.*?\?>/g,'"test"'),{window,document,setTimeout,clearTimeout,encodeURIComponent});
  const press=()=>submit({preventDefault(){},stopImmediatePropagation(){}});
  assert.equal(scripts.length,0);
  const blocked=press();
  scripts[0].onerror();
  await blocked;
  assert.deepEqual(tokens,[]);
  const pending=press();
  await press();
  window.grecaptcha={ready:fn=>fn(),execute:()=>token};
  scripts[1].onload();
  await pending;
  assert.deepEqual(tokens,[]);
  token='first';await press();
  token='second';await press();
  assert.deepEqual(tokens,['first','second']);
  assert.equal(scripts.length,2);
});
