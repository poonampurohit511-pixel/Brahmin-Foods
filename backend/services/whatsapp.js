const axios = require('axios');

const maskPhone = (value = '') => {
  const phone = String(value || '');
  if (phone.length <= 4) return '****';
  return `${phone.slice(0, 3)}***${phone.slice(-3)}`;
};

const readFast2SmsMessage = (data) => {
  if (!data) return '';
  if (typeof data === 'string') return data;
  return data.message || data.description || data.reason || data.error || JSON.stringify(data);
};

/**
 * Send WhatsApp notification to admin about new order.
 * @param {Object} order - Order details
 */
async function sendWhatsAppNotification(order) {
  console.log('WhatsApp notification started');

  try {
    const apiKey = process.env.FAST2SMS_WHATSAPP_API_KEY;
    const templateId = process.env.FAST2SMS_WHATSAPP_TEMPLATE_ID;
    const messageId = process.env.FAST2SMS_WHATSAPP_MESSAGE_ID;
    const adminPhone1 = process.env.FAST2SMS_WHATSAPP_ADMIN_1;
    const adminPhone2 = process.env.FAST2SMS_WHATSAPP_ADMIN_2;

    console.log('WhatsApp service config:');
    console.log('   API Key configured:', Boolean(apiKey));
    console.log('   Template ID:', templateId);
    console.log('   Message ID:', messageId);
    console.log('   Admin 1:', maskPhone(adminPhone1));
    console.log('   Admin 2:', adminPhone2 ? maskPhone(adminPhone2) : 'not configured');

    const missing = [
      ['FAST2SMS_WHATSAPP_API_KEY', apiKey],
      ['FAST2SMS_WHATSAPP_TEMPLATE_ID', templateId],
      ['FAST2SMS_WHATSAPP_MESSAGE_ID', messageId],
      ['FAST2SMS_WHATSAPP_ADMIN_1', adminPhone1]
    ].filter(([, value]) => !value).map(([key]) => key);

    if (missing.length) {
      console.warn(`WhatsApp notification skipped. Missing env: ${missing.join(', ')}`);
      return [];
    }

    const itemsList = (order.items || [])
      .map(item => `${item.name} x${item.quantity}`)
      .join(', ');

    const orderId = order.id || 'N/A';
    const customer = order.customer_name || 'N/A';
    const phone = order.phone || 'N/A';
    const items = itemsList || 'N/A';
    const address = order.address || 'N/A';
    const delivery = order.delivery_type || 'Standard';
    const total = order.total_price || 'N/A';
    const templateVariables = [
      orderId,
      customer,
      phone,
      items,
      address,
      delivery,
      total
    ].map(value => String(value).replace(/\|/g, '/'));

    console.log('Sending WhatsApp notification to admin phones...');
    console.log(`   Order ID: ${orderId}`);
    console.log(`   Customer: ${customer}, Phone: ${maskPhone(phone)}`);
    console.log(`   Items: ${items}`);
    console.log(`   Address: ${address}`);
    console.log(`   Delivery: ${delivery}`);
    console.log(`   Total: ${total}`);

    const adminNumbers = [adminPhone1, adminPhone2].filter(Boolean);
    console.log(`Admin numbers to notify (${adminNumbers.length}):`, adminNumbers.map(maskPhone));

    const results = [];

    for (const adminNumber of adminNumbers) {
      try {
        console.log(`Attempting WhatsApp send to: ${maskPhone(adminNumber)}`);

        const url = 'https://www.fast2sms.com/dev/whatsapp';
        const requestData = {
          route: 'whatsapp',
          numbers: adminNumber,
          template_id: templateId,
          message_id: messageId,
          variables_values: templateVariables.join('|'),
          var1: String(orderId),
          var2: String(customer),
          var3: String(phone),
          var4: String(items),
          var5: String(address),
          var6: String(delivery),
          var7: String(total)
        };

        console.log('Request URL:', url);
        console.log('Request template:', { template_id: templateId, message_id: messageId });

        const response = await axios.post(url, new URLSearchParams(requestData), {
          headers: {
            authorization: apiKey,
            'Content-Type': 'application/x-www-form-urlencoded'
          },
          timeout: 10000
        });

        console.log(`WhatsApp API success (${maskPhone(adminNumber)}):`);
        console.log('   Status:', response.status);
        console.log('   Response:', JSON.stringify(response.data, null, 2));
        results.push({ adminNumber, ok: true, response: response.data });
      } catch (error) {
        const vendorMessage = readFast2SmsMessage(error.response?.data);
        const displayNamePending = /display name approval/i.test(vendorMessage);

        console.error(`Failed to send WhatsApp to ${maskPhone(adminNumber)}:`);
        console.error('   Error Type:', error.code || 'UNKNOWN');
        console.error('   HTTP Status:', error.response?.status || 'No response');
        console.error('   API Error Response:', JSON.stringify(error.response?.data, null, 2));
        console.error('   Error Message:', error.message);

        if (displayNamePending) {
          console.error('   Action needed: Fast2SMS still has this WhatsApp sender/display name pending approval. Click Sync Details in Fast2SMS or ask Fast2SMS support to refresh/approve the sender number.');
        }

        results.push({ adminNumber, ok: false, error: vendorMessage || error.message });
      }
    }

    if (results.length && results.every(result => !result.ok)) {
      const error = new Error(`All WhatsApp sends failed: ${results.map(result => result.error).join(' | ')}`);
      error.results = results;
      throw error;
    }

    return results;
  } catch (error) {
    console.error('WhatsApp service error:', error.message);
    console.error(error.stack);
    throw error;
  }
}

module.exports = { sendWhatsAppNotification };
