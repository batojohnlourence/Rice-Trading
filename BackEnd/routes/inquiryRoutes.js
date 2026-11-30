const express = require("express");
const Inquiry = require("../models/Inquiry");
const { requireAuth } = require("../middleware/authMiddleware");

const router = express.Router();

// SUBMIT A NEW INQUIRY FOR THE AUTHENTICATED USER
router.post("/", requireAuth, async (req, res) => {
    try {
        const { message, product, quantity } = req.body;
        const name = typeof req.authUser.displayName === "string" ? req.authUser.displayName.trim() : "";
        const email = typeof req.authUser.email === "string" ? req.authUser.email.trim().toLowerCase() : "";
        const contactNumber = typeof req.authUser.phone === "string" ? req.authUser.phone.trim() : "";
        const normalizedMessage = typeof message === "string" ? message : "";

        if (message !== undefined && typeof message !== "string") {
            return res.status(400).json({ message: "Message must be text." });
        }

        if (
            typeof product !== "string" ||
            typeof quantity !== "string" ||
            !name ||
            !email ||
            !product.trim() ||
            !contactNumber ||
            !quantity.trim()
        ) {
            return res.status(400).json({
                message: "Complete your full name, email address, and contact number in My Profile before submitting."
            });
        }

        const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailPattern.test(email)) {
            return res.status(400).json({ message: "Add a valid email address to My Profile before submitting." });
        }

        if (!/^(?:[1-9]|[1-4]\d|50) kg$/.test(quantity.trim())) {
            return res.status(400).json({ message: "Choose a quantity from 1 kg through 50 kg." });
        }

        if (
            name.length > 100 ||
            email.length > 254 ||
            normalizedMessage.trim().length > 3000 ||
            contactNumber.length > 50 ||
            quantity.trim().length > 100 ||
            product.trim().length > 100
        ) {
            return res.status(400).json({ message: "One or more fields exceed the allowed length." });
        }

        const inquiry = await Inquiry.create({
            name,
            email,
            message: normalizedMessage.trim(),
            contactNumber,
            quantity: quantity.trim(),
            product: product.trim(),
            userId: req.authUser._id
        });

        res.status(201).json({
            message: "Your message has been submitted successfully.",
            inquiryId: inquiry._id
        });
    } catch (error) {
        console.error("Submit inquiry error:", error);
        res.status(500).json({ message: "Unable to submit your message." });
    }
});

// RETURN ONLY INQUIRIES OWNED BY THE AUTHENTICATED USER
router.get("/mine", requireAuth, async (req, res) => {
    try {
        const inquiries = await Inquiry.find({ userId: req.authUser._id })
            .select("-userId")
            .sort({ createdAt: -1 });
        res.json(inquiries);
    } catch (error) {
        console.error("Fetch user inquiries error:", error);
        res.status(500).json({ message: "Unable to retrieve your inquiries." });
    }
});

// CANCEL AN OWN INQUIRY
router.patch("/:id/cancel", requireAuth, async (req, res) => {
    try {
        const reason = typeof req.body.cancellationReason === "string" ? req.body.cancellationReason.trim() : "";
        if (!reason) {
            return res.status(400).json({ message: "A cancellation reason is required." });
        }
        if (reason.length > 500) {
            return res.status(400).json({ message: "Cancellation reason must be 500 characters or fewer." });
        }

        const inquiry = await Inquiry.findOneAndUpdate(
            {
                _id: req.params.id,
                userId: req.authUser._id,
                status: { $in: ["New", "In Progress"] }
            },
            { $set: { status: "Cancelled", cancellationReason: reason } },
            { new: true, runValidators: true }
        ).select("-userId");
        if (!inquiry) {
            const existing = await Inquiry.exists({ _id: req.params.id, userId: req.authUser._id });
            if (!existing) return res.status(404).json({ message: "Inquiry not found." });
            return res.status(409).json({ message: "This inquiry can no longer be cancelled." });
        }

        res.json({ message: "Inquiry cancelled successfully.", inquiry });
    } catch (error) {
        if (error.name === "CastError") {
            return res.status(400).json({ message: "Invalid inquiry ID." });
        }
        console.error("Cancel inquiry error:", error);
        res.status(500).json({ message: "Unable to cancel the inquiry." });
    }
});

module.exports = router;
