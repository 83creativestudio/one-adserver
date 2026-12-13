// Run from the app container every minute. Never print secrets or response payloads.
const token = process.env.SHOP_JOB_SECRET;
if (!token || token.length < 32) throw Error('Configure SHOP_JOB_SECRET');
const response = await fetch('http://127.0.0.1:3000/api/shop-jobs', {
  method: 'POST',
  redirect: 'error',
  headers: { Authorization: 'Bearer ' + token },
  signal: AbortSignal.timeout(200000),
});
if (!response.ok) throw Error('Shop job HTTP ' + response.status);
const { sent, failed } = await response.json();
console.log('Shop events sent', sent, 'failed', failed);
if (failed) process.exitCode = 1;
