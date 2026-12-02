/**
 * Read-only credential check for NowPayments. Creates nothing and prints no secrets.
 * Usage: pnpm pay:check
 */
import { config as loadDotenv } from 'dotenv';

loadDotenv({ path: ['.env', '../.env'] });

async function main(): Promise<void> {
  const key = process.env.NOWPAYMENTS_API_KEY;
  const base = (process.env.NOWPAYMENTS_API_BASE ?? 'https://api-sandbox.nowpayments.io/v1').replace(/\/$/, '');
  const ipnUrl = process.env.NOWPAYMENTS_IPN_URL;

  if (!key) {
    console.log('NOWPAYMENTS_API_KEY: missing');
    process.exit(1);
  }

  console.log(`base: ${base}`);
  console.log(`key: ${key.slice(0, 3)}… (len ${key.length})`);
  console.log(`ipn callback configured: ${ipnUrl ? 'yes' : 'no (needed for real IPNs)'}`);

  // A 404 means the key authenticated but the id does not exist; 403 means the key is rejected.
  const response = await fetch(`${base}/payment/1234567890`, { headers: { 'x-api-key': key } });
  const body = (await response.text()).slice(0, 120);

  if (response.status === 404) {
    console.log('RESULT: key authenticates against the configured base');
  } else if (response.status === 403) {
    console.log(`RESULT: key REJECTED by this base (${body})`);
    const alternate = base.includes('sandbox')
      ? 'https://api.nowpayments.io/v1'
      : 'https://api-sandbox.nowpayments.io/v1';
    const probe = await fetch(`${alternate}/payment/1234567890`, { headers: { 'x-api-key': key } });
    if (probe.status === 404) {
      console.log(`DIAGNOSIS: the key authenticates at ${alternate} (${alternate.includes('sandbox') ? 'sandbox' : 'PRODUCTION'}).`);
      console.log('           Sandbox and production keys are different — update one of them deliberately.');
    } else {
      console.log(`DIAGNOSIS: the key is rejected by both bases (alternate ${probe.status}).`);
    }
    process.exitCode = 2;
  } else {
    console.log(`RESULT: unexpected ${response.status} ${body}`);
    process.exitCode = 3;
  }
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
