const nodemailer = require('nodemailer');

// 1. Create the transporter (The 'mailman')
const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS
  }
});

// 2. The function to send the order email
const sendOrderEmail = async (order) => {
  // Create a clean list of items for the email body
  const itemsList = order.items.map(item => 
    `<li>${item.name} - ${item.quantity} x ₹${item.price} (${item.weight || 'N/A'})</li>`
  ).join('');

  const mailOptions = {
    from: `"Brahmin Foods Orders" <${process.env.EMAIL_USER}>`,
    to: process.env.ADMIN_EMAIL,
    subject: `New Order Alert: #${order.id}`,
    html: `
      <div style="font-family: Arial, sans-serif; border: 1px solid #1A5D1A; padding: 20px;">
        <h2 style="color: #1A5D1A;">New Order Received!</h2>
        <p><strong>Customer Name:</strong> ${order.customer_name}</p>
        <p><strong>Phone:</strong> ${order.phone}</p>
        <p><strong>Address:</strong> ${order.address}</p>
        <hr>
        <h3>Ordered Items:</h3>
        <ul>${itemsList}</ul>
        <p><strong>Grand Total:</strong> ₹${order.total_price}</p>
        <p><strong>Payment Status:</strong> Paid (Razorpay)</p>
      </div>
    `
  };

  return transporter.sendMail(mailOptions);
};

module.exports = { sendOrderEmail };