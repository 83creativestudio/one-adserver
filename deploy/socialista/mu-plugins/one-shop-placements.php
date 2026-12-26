<?php
/**
 * Plugin Name: Socialista — ONE. Digital advertising
 * Description: Additional bookable inventory. Existing theme tags remain independent.
 */
defined('ABSPATH') || exit;
// Start the publisher consent flow even on pages with no eligible Google turn.
// Queue defaults before Site Kit. Google CMP owns updates for ads and analytics.
add_action('wp_head', static function () {
    if (is_preview() || is_feed() || is_admin()) return;
    ?>
<script id="one-socialista-defaults">
window.dataLayer = window.dataLayer || [];
function gtag(){window.dataLayer.push(arguments);}
gtag('consent', 'default', {
    ad_storage:'denied', ad_user_data:'denied', ad_personalization:'denied',
    analytics_storage:'denied', wait_for_update:1500
});
</script>
<script async id="one-socialista-consent" data-one-client="ca-pub-5345668671303837" src="https://adserver.onedigital.com.cy/ad.js?v=6"></script>
    <?php
}, -100);

// Keep the privacy control independent of the inventory page restrictions.
add_action('wp_footer', static function () {
    if (is_preview() || is_feed() || is_admin()) return;
    ?>
<div style="background:#202020;text-align:center;padding:8px 0">
    <a id="one-privacy-footer" href="<?php echo esc_url(home_url('/πολιτική-cookies-socialista/')); ?>" style="display:inline-block;color:#fff;text-decoration:underline;padding:12px">Ρυθμίσεις απορρήτου και πολιτική cookies</a>
</div>
<script id="one-privacy-control">
(function(){
    const link = document.getElementById('one-privacy-footer');
    const fc = window.googlefc = window.googlefc || {};
    (fc.callbackQueue = fc.callbackQueue || []).push({CONSENT_API_READY:function(){
        if (typeof window.googlefc.showRevocationMessage === 'function') {
            link.textContent = 'Ρυθμίσεις απορρήτου';
        }
    }});
    link.addEventListener('click', function(event){
        if (typeof window.googlefc?.showRevocationMessage !== 'function') return;
        window.googlefc.showRevocationMessage();
        event.preventDefault();
    });
})();
</script>
    <?php
}, 15);
add_action('wp_footer', static function () {
    if ((!is_front_page() && !is_singular('post')) || is_preview() || is_feed()) return;
    ?>
<style id="one-shop-layout">
.one-shop-slot:empty,.one-shop-slot[hidden],.one-shop-sticky[hidden]{display:none!important}
.one-shop-slot:not(:empty){clear:both;margin:16px auto;text-align:center}
.one-shop-sticky{position:fixed;z-index:9999;bottom:env(safe-area-inset-bottom,0);left:50%;transform:translateX(-50%);width:min(320px,100%);background:#fff}
.one-shop-sticky .one-shop-slot{margin:0}
.one-shop-sticky button{position:absolute;right:0;bottom:100%;border:0;background:#222;color:white;font:22px/32px sans-serif;width:36px;cursor:pointer}
@media(min-width:768px){.one-shop-sticky{display:none!important}}
</style>
<script id="one-shop-inventory">
(function(){
 if(document.querySelector('.one-shop-slot'))return;
 const find=s=>document.querySelector(s);
 function slot(id,device){
  const el=document.createElement('div');
  el.className='one-shop-slot';
  el.dataset.onePlacement=id;
  el.dataset.oneDevice=device;
  return el;
 }
 const side=find('.td-a-rec-id-sidebar');
 if(side)side.after(slot('bcce3df5-3fb2-4a17-bfdd-49ff9723a705','desktop'));
 if(document.body.classList.contains('home')){
   const top=find('[data-one-placement^="a338e375-"]');
   if(top)top.before(slot('105a82b1-7cb1-40f5-a0e4-9a31f457f675','desktop'),slot('2e659457-1dec-4fe7-8eb8-ea16f5dc9eb7','mobile'));
   const feature=find('.td_block_big_grid_flex_1, .td_block_big_grid_flex_2, .td_block_big_grid_flex_3, [class*="td_block_big_grid"]');
   const row=feature?.closest('.tdc-row') || find('[data-one-placement^="eb0e3932-"]')?.closest('.tdc-row');
   if(row)row.after(slot('5bd56508-8307-42f3-8476-682973bcd394','desktop'));
 }else{
   const body=find('.tdb_single_content .tdb-block-inner, .td-post-content');
   const paragraphs=body ? Array.from(body.querySelectorAll('p')).filter(p=>p.textContent.trim().length>20):[];
   const target=paragraphs[4] || paragraphs.at(-1) || find('.id_inline_ad0');
   if(target)target.after(slot('d7cd6ddf-c911-472d-b9f7-72ac90da6ce4','all'));
 }
 const sticky=document.createElement('aside');
 sticky.className='one-shop-sticky';
 sticky.hidden=true;
 const ad=slot('1a077678-55ab-4ec2-b8c3-ca3bbfd5383d','mobile');
 const close=document.createElement('button');
 close.type='button';close.textContent='×';close.setAttribute('aria-label','Κλείσιμο διαφήμισης');
 close.onclick=()=>sticky.remove();
 ad.addEventListener('load',e=>{if(e.target.tagName==='IMG')sticky.hidden=false},true);
 sticky.append(close,ad);
 document.body.appendChild(sticky);
 if(window.__oneAdserverScan)window.__oneAdserverScan();
 else{
  const script=document.createElement('script');
  script.src='https://adserver.onedigital.com.cy/ad.js?v=6';
  script.async=true;
  document.head.appendChild(script);
 }
})();
</script>
    <?php
}, 90);
