
const mongoose = require("mongoose");

const inquirySchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: true,
            trim: true
        },

        email: {
            type: String,
            required: true,
            trim: true,
            lowercase: true
        },

        message: {
            type: String,
            default: "",
            trim: true,
            maxlength: 3000
        },

        contactNumber: { type: String, trim: true, maxlength: 50, default: "" },
        quantity: { type: String, trim: true, maxlength: 100, default: "" },

        product: {
            type: String,
            default: "",
            trim: true
        },

        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null
        },

        status: {
            type: String,
            enum: ["New", "In Progress", "Resolved", "Cancelled"],
            default: "New"
        },

        cancellationReason: { type: String, trim: true, maxlength: 500, default: "" }
    },
    {
        timestamps: true
    }
);

module.exports = mongoose.model("Inquiry", inquirySchema);
