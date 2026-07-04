require('dotenv').config();
const { sendWhatsAppNotification } = require('./services/whatsapp');

const rawMessage = `New order received on Brahmin Foods.

Order ID: 120
Customer: Y Sai Krishna Manoj
Phone: 8331804872
Items: Chakkalu x1, Karappusa x1, Minapa Vadiyalu x1, Ariselu (Ghee) x1, Allam Pachadi x1, Nimmakaya Pachadi x1, Karivepaku Podi x1, Vellulli Karam x1
Address: Flat no 107, dharma block , sai sandeep towers,puttaparthi, 515134
Link road, Near gokulam, ANANTHAPUR, Andhra Pradesh, 515134, ANANTHAPUR
Delivery: courier
Amount: Rs. 1170

Please check the admin panel.
www.brahminfoods.in/admin/dashboard?tab=orders`;

(async () => {
  console.log('📲 Running direct raw WhatsApp text test...');
  const success = await sendWhatsAppNotification({ rawMessage }, {
    numbers: process.env.FAST2SMS_WHATSAPP_ADMIN_1 || process.env.FAST2SMS_WHATSAPP_ADMIN_NUMBERS,
    rawMessage
  });
  console.log(`\n✅ Raw WhatsApp test finished. success=${success}`);
})();
