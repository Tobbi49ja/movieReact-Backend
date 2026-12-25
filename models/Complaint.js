const mongoose = require('mongoose');

const complaintSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    subject: { type: String, required: true, trim: true, maxlength: 120 },
    message: { type: String, required: true, trim: true, maxlength: 2000 },
    status: { type: String, enum: ['open', 'answered', 'solved'], default: 'open' },
    reply: { type: String, maxlength: 2000, default: '' },
    repliedAt: { type: Date },
    userSeenReply: { type: Boolean, default: false },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Complaint', complaintSchema);
