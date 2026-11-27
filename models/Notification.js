const mongoose = require('mongoose');

const notificationSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 80 },
    body: { type: String, required: true, trim: true, maxlength: 280 },
    type: {
      type: String,
      enum: ['announcement', 'movie', 'update'],
      default: 'announcement',
    },
    link: { type: String, trim: true, default: '' },
    createdAt: { type: Date, default: Date.now, index: true },
  },
  { timestamps: false }
);

module.exports = mongoose.model('Notification', notificationSchema);
