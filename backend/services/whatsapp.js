const axios = require('axios');

/**
 * Send WhatsApp notification to admin about new order
 * @param {Object} order - Order details
 */
async function sendWhatsAppNotification(order) {
  console.log('🔴 WHATSAPP FUNCTION CALLED - START');
  try {
    const apiKey = process.env.FAST2SMS_WHATSAPP_API_KEY;
    const templateId = process.env.FAST2SMS_WHATSAPP_TEMPLATE_ID;
    const messageId = process.env.FAST2SMS_WHATSAPP_MESSAGE_ID;
    const adminPhone1 = process.env.FAST2SMS_WHATSAPP_ADMIN_1;
    const adminPhone2 = process.env.FAST2SMS_WHATSAPP_ADMIN_2;

    console.log('🔍 WhatsApp Service Debug Info:');
    console.log('   API Key configured:', !!apiKey);
    console.log('   Template ID:', templateId);
    console.log('   Message ID (raw):', messageId);
    console.log('   Message ID (type):', typeof messageId);
    console.log('   Admin 1:', adminPhone1);
    console.log('   Admin 2:', adminPhone2);

    if (!apiKey) {
      console.log('⚠️  FAST2SMS_WHATSAPP_API_KEY not configured. Skipping WhatsApp notification.');
      return;
    }

    // Format order summary
    const itemsList = order.items
      .map(item => `${item.name} x${item.quantity}`)
      .join(', ');

    const orderId = order.id || 'N/A';
    const customer = order.customer_name;
    const phone = order.phone;
    const items = itemsList;
    const address = order.address;
    const delivery = order.delivery_type || 'Standard';
    const total = order.total_price;

    console.log(`📱 Sending WhatsApp notification to admin phones...`);
    console.log(`   Order ID: ${orderId}`);
    console.log(`   Customer: ${customer}, Phone: ${phone}`);
    console.log(`   Items: ${items}`);
    console.log(`   Address: ${address}`);
    console.log(`   Delivery: ${delivery}`);
    console.log(`   Total: ${total}`);

    // Send to both admin numbers
    const adminNumbers = [adminPhone1, adminPhone2].filter(num => num);
    console.log(`📱 Admin numbers to notify (${adminNumbers.length}):`, adminNumbers);

    for (const adminNumber of adminNumbers) {
      try {
        console.log(`\n📱 Attempting WhatsApp send to: ${adminNumber}`);

        // Fast2SMS WhatsApp API endpoint
        const url = 'https://www.fast2sms.com/dev/whatsapp';
        
        // Build request data with all 7 template parameters + message_id
        // Template placeholders: {{1}} Order ID, {{2}} Customer, {{3}} Phone, {{4}} Items, {{5}} Address, {{6}} Delivery, {{7}} Amount
        const requestData = {
          route: 'whatsapp',
          numbers: adminNumber,
          template_id: templateId,
          message_id: messageId,  // REQUIRED by Fast2SMS API
          var1: String(orderId),          // {{1}} Order ID
          var2: String(customer),         // {{2}} Customer Name
          var3: String(phone),            // {{3}} Phone
          var4: String(items),            // {{4}} Items
          var5: String(address),          // {{5}} Address
          var6: String(delivery),         // {{6}} Delivery Type
          var7: String(total)             // {{7}} Amount
        };

        console.log('📤 Request URL:', url);
        console.log('📤 Request Data:', JSON.stringify(requestData, null, 2));
        console.log('📤 Headers: authorization (hidden), Content-Type: application/x-www-form-urlencoded');

        const params = new URLSearchParams(requestData);
        
        const response = await axios.post(url, params, {
          headers: {
            authorization: apiKey,
            'Content-Type': 'application/x-www-form-urlencoded'
          },
          timeout: 10000
        });

        console.log(`✅ WhatsApp API Success (${adminNumber}):`);
        console.log(`   Status: ${response.status}`);
        console.log(`   Response:`, JSON.stringify(response.data, null, 2));
        
      } catch (error) {
        console.error(`\n❌ Failed to send WhatsApp to ${adminNumber}:`);
        console.error(`   Error Type: ${error.code || 'UNKNOWN'}`);
        console.error(`   HTTP Status: ${error.response?.status || 'No response'}`);
        console.error(`   API Error Response:`, JSON.stringify(error.response?.data, null, 2));
        console.error(`   Error Message:`, error.message);
        if (error.response?.headers) {
          console.error(`   Response Headers:`, error.response.headers);
        }
      }
    }
  } catch (error) {
    console.error('❌ WhatsApp service error:', error.message);
    console.error(error.stack);
  }
}

module.exports = { sendWhatsAppNotification };
