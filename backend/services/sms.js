const https = require('https');
const querystring = require('querystring');

const cleanEnv = (value) => String(value || '').trim();

const splitNumbers = (value) => cleanEnv(value)
  .split(',')
  .map((number) => number.replace(/\D/g, ''))
  .map((number) => number.startsWith('91') && number.length === 12 ? number.slice(2) : number)
  .filter((number) => /^[6-9]\d{9}$/.test(number));

const envAdminNumbers = Object.keys(process.env)
  .filter((key) => /^SMS_ADMIN_\d+$/.test(key) || /^FAST2SMS_ADMIN_\d+$/.test(key))
  .sort((a, b) => Number(a.split('_').pop()) - Number(b.split('_').pop()))
  .flatMap((key) => splitNumbers(process.env[key]));

const smsConfig = {
  apiKey: cleanEnv(process.env.FAST2SMS_API_KEY),
  route: cleanEnv(process.env.FAST2SMS_ROUTE) || 'q',
  senderId: cleanEnv(process.env.FAST2SMS_SENDER_ID),
  templateId: cleanEnv(process.env.FAST2SMS_TEMPLATE_ID),
  adminNumbers: [
    ...splitNumbers(process.env.FAST2SMS_ADMIN_NUMBERS),
    ...envAdminNumbers
  ].filter((number, index, numbers) => numbers.indexOf(number) === index)
};

const missingSmsKeys = () => [
  ['FAST2SMS_API_KEY', smsConfig.apiKey]
].filter(([, value]) => !value || /^your_/i.test(value)).map(([key]) => key);

const formatOrderSms = (order) => {
  const name = String(order.customer_name || 'Customer').slice(0, 35);
  const total = Number(order.total_price || 0);
  return `Brahmin Foods order #${order.id}: ${name}, ${order.phone || '-'}, Rs.${total}. Check admin panel.`;
};

const postToFast2Sms = (payload) => new Promise((resolve, reject) => {
  const body = querystring.stringify(payload);
  const request = https.request({
    hostname: 'www.fast2sms.com',
    path: '/dev/bulkV2',
    method: 'POST',
    headers: {
      authorization: smsConfig.apiKey,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': Buffer.byteLength(body)
    },
    timeout: 15000
  }, (response) => {
    let data = '';
    response.on('data', (chunk) => { data += chunk; });
    response.on('end', () => {
      let parsed = data;
      try {
        parsed = JSON.parse(data);
      } catch (_) {}

      if (response.statusCode >= 200 && response.statusCode < 300 && parsed && parsed.return !== false) {
        resolve(parsed);
        return;
      }

      const error = new Error(`Fast2SMS request failed with status ${response.statusCode}`);
      error.response = parsed;
      reject(error);
    });
  });

  request.on('timeout', () => request.destroy(new Error('Fast2SMS request timed out')));
  request.on('error', reject);
  request.write(body);
  request.end();
});

const sendSmsNotification = async (order) => {
  const missing = missingSmsKeys();
  if (missing.length) {
    console.warn(`Fast2SMS notification skipped: configure ${missing.join(', ')}.`);
    return false;
  }

  if (!smsConfig.adminNumbers.length) {
    console.warn('Fast2SMS notification skipped: configure SMS_ADMIN_1 or FAST2SMS_ADMIN_NUMBERS.');
    return false;
  }

  const message = formatOrderSms(order);
  const payload = {
    route: smsConfig.route,
    message,
    language: 'english',
    flash: '0',
    numbers: smsConfig.adminNumbers.join(',')
  };

  if (smsConfig.senderId) payload.sender_id = smsConfig.senderId;
  if (smsConfig.templateId) payload.template_id = smsConfig.templateId;

  try {
    const response = await postToFast2Sms(payload);
    console.log(`Fast2SMS notification sent to ${smsConfig.adminNumbers.join(',')}:`, response);
    return true;
  } catch (error) {
    console.error('Fast2SMS notification failed:', error.message, error.response || '');
    return false;
  }
};

module.exports = {
  sendSmsNotification,
  formatOrderSms
};
