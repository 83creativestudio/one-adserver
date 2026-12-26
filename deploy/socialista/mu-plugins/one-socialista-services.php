<?php
/**
 * Plugin Name: Socialista — optional third-party services
 */
defined('ABSPATH') || exit;

// The OneSignal v3 plugin emits an invalid init even on unconfigured installs.
add_action('wp', static function () {
    $id = get_option('OneSignalWPSetting')['app_id'] ?? '';
    if (!is_string($id) || !wp_is_uuid($id)) {
        remove_action('wp_head', 'onesignal_init');
    }
});

// Handle both imported Instagram frames and WordPress blockquote embeds.
// Only fixed Instagram origins and shortcode paths can become active frames.
function socialista_instagram_placeholders($html) {
    if (stripos($html, 'instagram.com') === false) return $html;
    $html = preg_replace('~<script\b[^>]*\s+src\s*=\s*["\'](?:https?:)?//(?:www\.)?instagram\.com/embed\.js(?:\?[^"\']*)?["\'][^>]*>\s*</script>~i', '', $html) ?? $html;
    return preg_replace_callback(
        '~<(iframe|blockquote)\b[^>]*?\s(?:src|data-instgrm-permalink)\s*=\s*["\'](?:https?:)?//(?:www\.)?instagram\.com/((?:p|reel|tv)/[\w-]+)(?=[/?#"\'])[^>]*>.*?</\1\s*>~is',
        static function ($match) {
            $url = 'https://www.instagram.com/' . $match[2] . '/';
            return '<div class="one-instagram" style="text-align:center;margin:1em auto;max-width:540px">'
                . 'Η προβολή συνδέεται με το Instagram (Meta), που μπορεί να χρησιμοποιήσει cookies και να λάβει τη διεύθυνση IP σας.<br>'
                . '<button type="button" data-one-instagram="' . esc_url($url . 'embed/captioned/') . '">Φόρτωση Instagram</button> '
                . '<a target="_blank" rel="noopener noreferrer" href="' . esc_url($url) . '">Άνοιγμα στο Instagram</a></div>';
        }, $html
    ) ?? $html;
}
add_filter('the_content', 'socialista_instagram_placeholders', 999);

// Retain CF7's server verification, hidden fields and site key. Replace only
// the global page-load and change listeners with a per-submission token.
add_action('wp_enqueue_scripts', static function () {
    if (wp_script_is('wpcf7-recaptcha', 'enqueued')) {
        wp_dequeue_script('wpcf7-recaptcha');
        wp_dequeue_script('google-recaptcha');
        add_action('wp_footer', 'socialista_form_protection', 19);
    }
}, 100);

function socialista_form_protection() {
    $service = WPCF7_RECAPTCHA::get_instance();
    $actions = apply_filters('wpcf7_recaptcha_actions', ['homepage'=>'homepage', 'contactform'=>'contactform']);
    ?>
<script id="one-form-protection">
(function(){
    const forms = document.querySelectorAll('form.wpcf7-form');
    if (!forms.length) return;
    const key = <?php echo wp_json_encode($service->get_sitekey()); ?>;
    const action = <?php echo wp_json_encode($actions['contactform']); ?>;
    let loading;
    function load(){
        if (!loading) loading = new Promise((resolve,reject)=>{
            const script = document.createElement('script');
            script.src = 'https://www.google.com/recaptcha/api.js?render=' + encodeURIComponent(key);
            script.onload = ()=>window.grecaptcha?.ready ? window.grecaptcha.ready(resolve) : reject();
            script.onerror = reject;
            document.head.appendChild(script);
        });
        return loading;
    }
    forms.forEach(form=>{
        const field = form.querySelector('input[name="_wpcf7_recaptcha_response"]');
        if (!field) return;
        const submit = form.querySelector('[type="submit"]');
        const notice = document.createElement('div');
        notice.innerHTML = 'Με την αποστολή ενεργοποιείται το Google reCAPTCHA για προστασία από ανεπιθύμητα μηνύματα. Ισχύουν η <a href="https://policies.google.com/privacy">Πολιτική απορρήτου</a> και οι <a href="https://policies.google.com/terms">Όροι χρήσης</a> της Google.';
        const status = document.createElement('div');
        status.setAttribute('role','status');
        notice.appendChild(status);
        if (submit) submit.before(notice);
        else form.appendChild(notice);
        let busy = false;
        form.addEventListener('submit',async event=>{
            event.preventDefault();
            event.stopImmediatePropagation();
            if (busy) return;
            busy = true;
            field.value = '';
            status.textContent = 'Έλεγχος reCAPTCHA…';
            let timer;
            try {
                const token = await Promise.race([
                    load().then(()=>window.grecaptcha.execute(key,{action})),
                    new Promise((_,reject)=>{timer=setTimeout(reject,15000);})
                ]);
                if (!token) throw new Error('Empty token');
                field.value = token;
                status.textContent = '';
                await window.wpcf7.submit(form,{submitter:event.submitter});
            } catch {
                if (!window.grecaptcha?.ready) loading = null;
                status.textContent = 'Η αποστολή δεν επιβεβαιώθηκε. Ελέγξτε τη σύνδεση και το reCAPTCHA και δοκιμάστε ξανά.';
            } finally {
                clearTimeout(timer);
                busy = false;
            }
        },true);
    });
})();
</script>
    <?php
}

add_action('wp_footer', static function () {
    ?>
<script id="one-instagram-control">
document.addEventListener('click',function(event){
    const button = event.target.closest('button[data-one-instagram]');
    if (!button) return;
    const url = button.dataset.oneInstagram;
    if (!/^https:\/\/www\.instagram\.com\/(p|reel|tv)\/[\w-]+\/embed\/captioned\/$/.test(url)) return;
    const frame = document.createElement('iframe');
    frame.title = 'Instagram';
    frame.referrerPolicy = 'no-referrer';
    frame.style.cssText = 'display:block;width:100%;height:650px;border:0';
    frame.src = url;
    button.replaceWith(frame);
});
</script>
    <?php
});
