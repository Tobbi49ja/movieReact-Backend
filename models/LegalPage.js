const mongoose = require('mongoose');

const legalPageSchema = new mongoose.Schema(
  {
    doc: {
      type: String,
      enum: ['terms', 'privacy', 'copyright'],
      unique: true,
      required: true,
    },
    content: { type: String, maxlength: 60000, default: '' },
    updatedAt: { type: Date, default: Date.now },
  },
  { timestamps: false }
);

module.exports = mongoose.model('LegalPage', legalPageSchema);
