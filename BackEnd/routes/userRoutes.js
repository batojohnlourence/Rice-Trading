const express = require("express");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const nodemailer = require("nodemailer");
const User = require("../models/User");
const { hashSessionToken, requireAuth } = require("../middleware/authMiddleware");

const router = express.Router();
const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000;
const PASSWORD_RESET_DURATION_MS = 30 * 60 * 1000;
const PASSWORD_RESET_RESPONSE = "If an account exists for that email address, password reset instructions will be sent.";

function hashResetToken(token) {
    return crypto.createHash("sha256").update(token).digest("hex");
}

function getSmtpConfiguration() {
    const required = ["SMTP_HOST", "SMTP_PORT", "SMTP_SECURE", "SMTP_USER", "SMTP_PASS", "SMTP_FROM", "FRONTEND_BASE_URL"];
    const missing = required.filter((key) => !process.env[key]);
    const port = Number(process.env.SMTP_PORT);
    if (!Number.isInteger(port) || port < 1 || port > 65535) missing.push("SMTP_PORT");
    if (process.env.SMTP_SECURE && !["true", "false"].includes(process.env.SMTP_SECURE.toLowerCase())) {
        missing.push("SMTP_SECURE (use true or false)");
    }
    if (process.env.FRONTEND_BASE_URL) {
        try {
            const frontendUrl = new URL(process.env.FRONTEND_BASE_URL);
            const isLocalhost = ["localhost", "127.0.0.1"].includes(frontendUrl.hostname);
            if (frontendUrl.protocol !== "https:" && !(isLocalhost && frontendUrl.protocol === "http:")) {
                missing.push("FRONTEND_BASE_URL (must use HTTPS outside localhost)");
            }
        } catch {
            missing.push("FRONTEND_BASE_URL (must be a valid URL)");
        }
    }
    if (missing.length) {
        return { missing: [...new Set(missing)] };
    }

    return {
        config: {
            host: process.env.SMTP_HOST,
            port,
            secure: process.env.SMTP_SECURE.toLowerCase() === "true",
            auth: {
                user: process.env.SMTP_USER,
                pass: process.env.SMTP_PASS
            }
        }
    };
}

function publicUser(user) {
    return {
        id: user._id,
        username: user.username,
        displayName: user.displayName,
        email: user.email,
        phone: user.phone,
        address: user.address,
        profilePicture: user.profilePicture || "",
        role: user.role,
        loginCount: user.loginCount,
        lastLogin: user.lastLogin,
        createdAt: user.createdAt
    };
}

// REGISTER USER
router.post("/register", async (req, res) => {
    try {
        const { username, password, displayName } = req.body;

        if (typeof username !== "string" || typeof password !== "string" || typeof displayName !== "string" || !username.trim() || !password || !displayName.trim()) {
            return res.status(400).json({
                message: "Username, password, and display name are required."
            });
        }

        if (username.trim().length < 3) {
            return res.status(400).json({ message: "Username must be at least 3 characters." });
        }

        if (password.length < 8) {
            return res.status(400).json({ message: "Password must be at least 8 characters." });
        }

        if (displayName.trim().length > 100) {
            return res.status(400).json({ message: "Display name must be 100 characters or fewer." });
        }

        const normalizedUsername = username.trim();
        const existingUser = await User.findOne({ username: normalizedUsername });

        if (existingUser) {
            return res.status(409).json({ message: "Username is already taken." });
        }

        const hashedPassword = await bcrypt.hash(password, 12);
        const user = await User.create({
            username: normalizedUsername,
            password: hashedPassword,
            displayName: displayName.trim()
        });

        res.status(201).json({
            message: "Registration successful. You can now log in.",
            user: publicUser(user)
        });
    } catch (error) {
        if (error.code === 11000) {
            return res.status(409).json({ message: "Username is already taken." });
        }

        console.error("Registration error:", error);
        res.status(500).json({ message: "Unable to register user." });
    }
});

// LOGIN USER
router.post("/login", async (req, res) => {
    try {
        const { username, password } = req.body;

        if (typeof username !== "string" || typeof password !== "string" || !username.trim() || !password) {
            return res.status(400).json({ message: "Username and password are required." });
        }

        const user = await User.findOne({ username: username.trim() });
        if (!user || !(await bcrypt.compare(password, user.password))) {
            return res.status(401).json({ message: "Invalid username or password." });
        }

        const sessionToken = crypto.randomBytes(32).toString("hex");
        user.sessionTokenHash = hashSessionToken(sessionToken);
        user.sessionExpiresAt = new Date(Date.now() + SESSION_DURATION_MS);
        user.loginCount += 1;
        user.lastLogin = new Date();
        await user.save();

        res.json({
            message: "Login successful.",
            token: sessionToken,
            user: publicUser(user)
        });

    } catch (error) {
        console.error("Login error:", error);
        res.status(500).json({ message: "Unable to log in." });
    }
});

// REQUEST A ONE-TIME PASSWORD RESET LINK
router.post("/forgot-password", async (req, res) => {
    const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
        return res.status(400).json({ message: "Please provide a valid email address." });
    }

    const smtp = getSmtpConfiguration();
    if (smtp.missing) {
        return res.status(503).json({
            message: `Password recovery is not configured. Set ${smtp.missing.join(", ")} in the backend environment.`
        });
    }

    try {
        const transporter = nodemailer.createTransport(smtp.config);
        await transporter.verify();

        const user = await User.findOne({ email });
        if (!user) {
            return res.status(202).json({ message: PASSWORD_RESET_RESPONSE });
        }

        const token = crypto.randomBytes(32).toString("hex");
        const tokenHash = hashResetToken(token);
        const expiresAt = new Date(Date.now() + PASSWORD_RESET_DURATION_MS);
        user.passwordResetTokenHash = tokenHash;
        user.passwordResetExpiresAt = expiresAt;
        await user.save();

        const baseUrl = process.env.FRONTEND_BASE_URL.replace(/\/+$/, "") + "/";
        const resetUrl = new URL("reset-password.html", baseUrl);
        resetUrl.searchParams.set("token", token);
        try {
            await transporter.sendMail({
                from: process.env.SMTP_FROM,
                to: user.email,
                subject: "Reset your 5man's Rice Trading password",
                text: `Use this one-time link to reset your password. It expires in 30 minutes:\n\n${resetUrl.toString()}`,
                html: `<p>Use this one-time link to reset your password. It expires in 30 minutes:</p><p><a href="${resetUrl.toString()}">Reset password</a></p>`
            });
        } catch (error) {
            await User.updateOne(
                { _id: user._id, passwordResetTokenHash: tokenHash },
                { $set: { passwordResetTokenHash: null, passwordResetExpiresAt: null } }
            );
            throw error;
        }

        return res.status(202).json({ message: PASSWORD_RESET_RESPONSE });
    } catch (error) {
        console.error("Password reset email error:", error);
        return res.status(503).json({ message: "Password recovery email could not be sent. Please try again later." });
    }
});

// CONSUME A ONE-TIME PASSWORD RESET TOKEN
router.post("/reset-password", async (req, res) => {
    try {
        const { token, password } = req.body;
        if (typeof token !== "string" || !/^[a-f\d]{64}$/i.test(token)) {
            return res.status(400).json({ message: "This password reset link is invalid or has expired." });
        }
        if (typeof password !== "string" || password.length < 8) {
            return res.status(400).json({ message: "Password must be at least 8 characters." });
        }

        const tokenHash = hashResetToken(token);
        const hashedPassword = await bcrypt.hash(password, 12);
        const user = await User.findOneAndUpdate(
            {
                passwordResetTokenHash: tokenHash,
                passwordResetExpiresAt: { $gt: new Date() }
            },
            {
                $set: {
                    password: hashedPassword,
                    passwordResetTokenHash: null,
                    passwordResetExpiresAt: null,
                    sessionTokenHash: null,
                    sessionExpiresAt: null
                }
            },
            { new: true, runValidators: true }
        );

        if (!user) {
            return res.status(400).json({ message: "This password reset link is invalid or has expired." });
        }
        return res.json({ message: "Your password has been reset. Please log in with your new password." });
    } catch (error) {
        console.error("Password reset error:", error);
        return res.status(500).json({ message: "Unable to reset your password. Please try again." });
    }
});

// GET THE AUTHENTICATED USER'S PROFILE
router.get("/me", requireAuth, (req, res) => {
    res.json({ user: publicUser(req.authUser) });
});

// UPDATE ONLY THE AUTHENTICATED USER'S PROFILE
router.patch("/me", requireAuth, async (req, res) => {
    try {
        const fields = ["displayName", "email", "phone", "address"];
        const protectedFields = [
            "role", "password", "loginCount", "lastLogin",
            "sessionTokenHash", "sessionExpiresAt",
            "passwordResetTokenHash", "passwordResetExpiresAt"
        ];
        if (protectedFields.some((field) => req.body[field] !== undefined)) {
            return res.status(400).json({ message: "Protected account fields cannot be changed." });
        }
        for (const field of fields) {
            if (req.body[field] !== undefined && typeof req.body[field] !== "string") {
                return res.status(400).json({ message: `${field} must be text.` });
            }
        }

        const updates = {
            displayName: req.body.displayName?.trim(),
            email: req.body.email?.trim().toLowerCase(),
            phone: req.body.phone?.trim(),
            address: req.body.address?.trim()
        };

        if (updates.displayName !== undefined && (!updates.displayName || updates.displayName.length > 100)) {
            return res.status(400).json({ message: "Display name is required and must be 100 characters or fewer." });
        }
        if (updates.email !== undefined && updates.email.length > 254) {
            return res.status(400).json({ message: "Email must be 254 characters or fewer." });
        }
        if (updates.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(updates.email)) {
            return res.status(400).json({ message: "Please provide a valid email address." });
        }
        if (updates.phone !== undefined && updates.phone.length > 50) {
            return res.status(400).json({ message: "Phone number must be 50 characters or fewer." });
        }
        if (updates.address !== undefined && updates.address.length > 500) {
            return res.status(400).json({ message: "Address must be 500 characters or fewer." });
        }

        const fullName = updates.displayName ?? req.authUser.displayName;
        const email = updates.email ?? req.authUser.email;
        const phone = updates.phone ?? req.authUser.phone;
        if (!fullName?.trim() || !email?.trim() || !phone?.trim()) {
            return res.status(400).json({ message: "Full name, email address, and contact number are required." });
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || email.length > 254) {
            return res.status(400).json({ message: "Please provide a valid email address." });
        }

        if (req.body.profilePicture !== undefined) {
            if (req.body.profilePicture === null || req.body.profilePicture === "") {
                req.authUser.profilePicture = "";
            } else if (typeof req.body.profilePicture === "string") {
                const picture = req.body.profilePicture;
                const match = picture.match(/^data:image\/(jpeg|png|webp);base64,(.+)$/s);
                if (!match || picture.length > 400000) {
                    return res.status(400).json({ message: "Profile picture must be a valid JPG, PNG, or WebP image under 300 KB." });
                }
                const data = Buffer.from(match[2], "base64");
                if (data.length < 8 || data.length > 300000) {
                    return res.status(400).json({ message: "Profile picture must be under 300 KB." });
                }
                const jpg = data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
                const png = data.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
                const webp = data.subarray(0, 4).toString("ascii") === "RIFF" && data.subarray(8, 12).toString("ascii") === "WEBP";
                if (!jpg && !png && !webp) {
                    return res.status(400).json({ message: "Profile picture content is not a supported image." });
                }
                req.authUser.profilePicture = picture;
            } else {
                return res.status(400).json({ message: "Profile picture must be image data." });
            }
        }

        for (const field of fields) {
            if (updates[field] !== undefined) req.authUser[field] = updates[field];
        }
        await req.authUser.save();

        res.json({ message: "Profile saved.", user: publicUser(req.authUser) });
    } catch (error) {
        console.error("Profile update error:", error);
        res.status(500).json({ message: "Unable to save your profile." });
    }
});

// INVALIDATE THE ACTIVE SESSION
router.post("/logout", requireAuth, async (req, res) => {
    try {
        req.authUser.sessionTokenHash = null;
        req.authUser.sessionExpiresAt = null;
        await req.authUser.save();
        res.json({ message: "You have been logged out." });
    } catch (error) {
        console.error("Logout error:", error);
        res.status(500).json({ message: "Unable to log out." });
    }
});

module.exports = router;
