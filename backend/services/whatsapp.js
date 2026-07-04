const axios = require('axios');

const parseWhatsappNumbers = (value) => String(value || '')
  .split(',')
  .map((number) => number.replace(/\D/g, ''))
  .filter(Boolean);

const resolveWhatsAppAdmins = () => {
  const adminNumbers = Object.keys(process.env)
    .filter((key) => /^FAST2SMS_WHATSAPP_ADMIN(_\d+)?$/.test(key) && key !== 'FAST2SMS_WHATSAPP_ADMIN_NUMBERS')
    .sort((a, b) => a.localeCompare(b))
    .flatMap((key) => parseWhatsappNumbers(process.env[key]));

  const fromList = parseWhatsappNumbers(process.env.FAST2SMS_WHATSAPP_ADMIN_NUMBERS);
  return [...adminNumbers, ...fromList].filter((value, index, self) => self.indexOf(value) === index);
};

const formatOrderItems = (items) => {
  let parsedItems = items;
  if (typeof parsedItems === 'string') {
    try {
      parsedItems = JSON.parse(parsedItems);
    } catch (e) {
      parsedItems = [];
    }
  }

  if (!Array.isArray(parsedItems)) {
    return '';
  }

  return parsedItems.map((item) => {
    const name = typeof item.name === 'object'
      ? item.name.en || item.name.name || JSON.stringify(item.name)
      : String(item.name || 'Item');
    const qty = Number(item.quantity || 1);
    const weight = String(item.weight || '').trim();
    return weight ? `${name} - ${weight}x${qty}` : `${name} - x${qty}`;
  }).join(', ');
};

const normalizeTemplateValue = (value) => String(value || '')
  .replace(/\|/g, ' ')
  .replace(/\r?\n/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

/**
 * Send WhatsApp notification to admin about new order.
 * Fast2SMS approved templates must receive variables_values; raw text is ignored by this template.
 * @param {Object} order - Order details
 * @param {Object} [options] - Optional overrides
 * @param {string|string[]} [options.numbers] - Specific WhatsApp number(s) to send to for direct testing.
 */
async function sendWhatsAppNotification(order, options = {}) {
  console.log('WHATSAPP FUNCTION CALLED - START');
  try {
    const apiKey = process.env.FAST2SMS_WHATSAPP_API_KEY;
    const phoneNumberId = process.env.FAST2SMS_WHATSAPP_PHONE_NUMBER_ID;
    const messageId = process.env.FAST2SMS_WHATSAPP_MESSAGE_ID || process.env.FAST2SMS_WHATSAPP_TEMPLATE_ID;

    console.log('WhatsApp Service Debug Info:');
    console.log('   API Key configured:', !!apiKey);
    console.log('   WhatsApp Phone Number ID configured:', !!phoneNumberId);
    console.log('   Message ID configured:', !!messageId);

    if (!apiKey || !messageId) {
      console.log('FAST2SMS_WHATSAPP_API_KEY or FAST2SMS_WHATSAPP_MESSAGE_ID is not configured. Skipping WhatsApp notification.');
      return false;
    }

    const senderNumber = process.env.FAST2SMS_WHATSAPP_SENDER_NUMBER;
    if (!phoneNumberId && !senderNumber) {
      console.log('Neither FAST2SMS_WHATSAPP_PHONE_NUMBER_ID nor FAST2SMS_WHATSAPP_SENDER_NUMBER are configured. Skipping WhatsApp notification.');
      return false;
    }

    const itemsList = formatOrderItems(order.items);
    const orderId = String(order.id || 'N/A');
    const customer = String(order.customer_name || 'N/A');
    const phone = String(order.phone || '-');
    const items = itemsList || 'No items';
    const address = String(order.address || '-');
    const delivery = String(order.delivery_type || 'Standard');
    const total = String(order.total_price != null ? order.total_price : '0');

    const variablesValues = [
      normalizeTemplateValue(orderId),
      normalizeTemplateValue(customer),
      normalizeTemplateValue(phone),
      normalizeTemplateValue(items),
      normalizeTemplateValue(address),
      normalizeTemplateValue(delivery),
      normalizeTemplateValue(total)
    ].join('|');

    console.log('Sending WhatsApp notification to admin phones...');
    console.log(`   Order ID: ${orderId}`);
    console.log(`   Customer: ${customer}, Phone: ${phone}`);
    console.log(`   Items: ${items}`);
    console.log(`   Address: ${address}`);
    console.log(`   Delivery: ${delivery}`);
    console.log(`   Total: ${total}`);

    const configuredAdminNumbers = resolveWhatsAppAdmins();
    const targetNumbers = options.numbers
      ? parseWhatsappNumbers(options.numbers)
      : configuredAdminNumbers;

    if (!targetNumbers.length) {
      console.log('No WhatsApp target numbers configured. Skipping WhatsApp notification.');
      return false;
    }

    console.log(`Admin numbers to notify (${targetNumbers.length}):`, targetNumbers);

    let successCount = 0;
    for (const adminNumber of targetNumbers) {
      try {
        console.log(`\nAttempting WhatsApp send to: ${adminNumber}`);

        const url = 'https://www.fast2sms.com/dev/whatsapp';
        const params = {
          authorization: apiKey,
          numbers: adminNumber,
          message_id: messageId,
          variables_values: variablesValues
        };

        if (phoneNumberId) params.phone_number_id = phoneNumberId;
        if (!phoneNumberId && senderNumber) params.sender_number = senderNumber;

        console.log('Request URL:', url);
        console.log('Request Params:', JSON.stringify({ ...params, authorization: '***' }, null, 2));

        const response = await axios.get(url, {
          params,
          timeout: 10000
        });

        console.log(`WhatsApp API Success (${adminNumber}):`);
        console.log(`   Status: ${response.status}`);
        console.log('   Response:', JSON.stringify(response.data, null, 2));
        successCount += 1;
      } catch (error) {
        console.error(`\nFailed to send WhatsApp to ${adminNumber}:`);
        console.error(`   Error Type: ${error.code || 'UNKNOWN'}`);
        console.error(`   HTTP Status: ${error.response?.status || 'No response'}`);
        console.error('   API Error Response:', JSON.stringify(error.response?.data, null, 2));
        console.error(`   Error Message: ${error.message}`);
      }
    }

    return successCount > 0;
  } catch (error) {
    console.error('WhatsApp service error:', error.message);
    console.error(error.stack);
    return false;
  }
}

module.exports = { sendWhatsAppNotification };