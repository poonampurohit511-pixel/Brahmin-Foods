require('dotenv').config();
const axios = require('axios');
const querystring = require('querystring');
const apiKey = process.env.FAST2SMS_WHATSAPP_API_KEY;
const admin = (process.env.FAST2SMS_WHATSAPP_ADMIN_1 || process.env.FAST2SMS_WHATSAPP_ADMIN_NUMBERS || '').replace(/\D/g, '');
const url = 'https://www.fast2sms.com/dev/whatsapp';
const msg = `New order received on Brahmin Foods.\n\nOrder ID: 120\nCustomer: Y Sai Krishna Manoj\nPhone: 8331804872\nItems: Chakkalu x1, Karappusa x1, Minapa Vadiyalu x1, Ariselu (Ghee) x1, Allam Pachadi x1, Nimmakaya Pachadi x1, Karivepaku Podi x1, Vellulli Karam x1\nAddress: Flat no 107, dharma block , sai sandeep towers,puttaparthi, 515134\nLink road, Near gokulam, ANANTHAPUR, Andhra Pradesh, 515134, ANANTHAPUR\nDelivery: courier\nAmount: Rs. 1170\n\nPlease check the admin panel.\nwww.brahminfoods.in/admin/dashboard?tab=orders`;
const cases = [
  {name:'GET message_id+message', params:{authorization:apiKey,numbers:admin,message_id:process.env.FAST2SMS_WHATSAPP_MESSAGE_ID,message:msg}},
  {name:'GET message_id+message_body', params:{authorization:apiKey,numbers:admin,message_id:process.env.FAST2SMS_WHATSAPP_MESSAGE_ID,message_body:msg}},
  {name:'GET message_id+text', params:{authorization:apiKey,numbers:admin,message_id:process.env.FAST2SMS_WHATSAPP_MESSAGE_ID,text:msg}},
  {name:'GET template_id+message', params:{authorization:apiKey,numbers:admin,template_id:process.env.FAST2SMS_WHATSAPP_TEMPLATE_ID,message:msg}},
  {name:'GET message_id+template_name+message', params:{authorization:apiKey,numbers:admin,message_id:process.env.FAST2SMS_WHATSAPP_MESSAGE_ID,template_name:process.env.FAST2SMS_WHATSAPP_TEMPLATE_NAME,message:msg}},
  {name:'POST form message_id+message', type:'post', data:{authorization:apiKey,numbers:admin,message_id:process.env.FAST2SMS_WHATSAPP_MESSAGE_ID,message:msg}},
  {name:'POST form message_id+message_body', type:'post', data:{authorization:apiKey,numbers:admin,message_id:process.env.FAST2SMS_WHATSAPP_MESSAGE_ID,message_body:msg}},
  {name:'POST JSON message_id+message', type:'postjson', data:{authorization:apiKey,numbers:admin,message_id:process.env.FAST2SMS_WHATSAPP_MESSAGE_ID,message:msg}}
];

(async () => {
  for (const c of cases) {
    try {
      let resp;
      if (c.type === 'post') {
        resp = await axios.post(url, querystring.stringify(c.data), {
          headers: {'Content-Type': 'application/x-www-form-urlencoded'},
          timeout: 15000
        });
      } else if (c.type === 'postjson') {
        resp = await axios.post(url, c.data, {
          headers: {'Content-Type': 'application/json'},
          timeout: 15000
        });
      } else {
        resp = await axios.get(url, { params: c.params, timeout: 15000 });
      }
      console.log(c.name, '=>', resp.status, JSON.stringify(resp.data));
    } catch (e) {
      console.log(c.name, 'ERROR', e.response ? e.response.status : e.code, e.response ? JSON.stringify(e.response.data) : e.message);
    }
  }
})();
