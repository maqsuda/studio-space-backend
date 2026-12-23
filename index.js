import express from "express";
import { MongoClient, ObjectId } from "mongodb";
import cors from "cors";
import "dotenv/config";
import { createRemoteJWKSet, jwtVerify } from "jose";
const app = express();
const PORT = 8000;

const client = new MongoClient(process.env.MONGODB_URI);

export async function connectToMongoDB() {
  try {
    await client.connect();
    console.log("You successfully connected to MongoDB!");
    return client;
  } catch (err) {
    console.dir(err);
  }
}

app.use(cors());
app.use(express.json());

const mongoClient = await connectToMongoDB();
const db = mongoClient.db("studioSpace");
const studioCollection = db.collection("studio");
const bookingCollection = db.collection("bookings");

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function toObjectId(value) {
  if (typeof value !== "string" || !ObjectId.isValid(value)) {
    return null;
  }

  return new ObjectId(value);
}

function parseAmount(value) {
  if (value === null || value === undefined) {
    return 0;
  }

  const amount = Number(String(value).replace(/[^0-9.-]/g, ""));
  return Number.isFinite(amount) ? amount : 0;
}

const varifyToken = async (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader) {
    return res.status(401).send({ msg: "Unauthorize" });
  }
  const token = authHeader.split(" ")[1];
  if (!token) {
    return res.status(401).send({ msg: "Unauthorize" });
  }

  const JWKS = createRemoteJWKSet(
    new URL(`${process.env.CLIENT_URL}/api/auth/jwks`),
  );

  try {
    const { payload } = await jwtVerify(token, JWKS);
    next();
  } catch (error) {
    return res.status(500).send({ msg: "Server Error" });
  }
};

app.post("/add-studio", varifyToken, async (req, res) => {
  const data = req.body;
  const result = await studioCollection.insertOne(data);
  res.send(result);
});

app.get("/studios", async (req, res) => {
  const result = await studioCollection.find().toArray();
  res.send(result);
});

app.get("/featured-studios", async (req, res) => {
  const result = await studioCollection.find().limit(6).toArray();
  res.send(result);
});
app.get("/studio/:id", varifyToken, async (req, res) => {
  const { id } = req.params;
  const result = await studioCollection.findOne({ _id: new ObjectId(id) });
  res.send(result);
});

app.patch("/studio/:id", varifyToken, async (req, res) => {
  const { id } = req.params;
  const data = req.body;
  const result = await studioCollection.updateOne(
    { _id: new ObjectId(id) },
    { $set: data },
  );
  res.json(result);
});

app.delete("/studio/:id", varifyToken, async (req, res) => {
  const { id } = req.params;
  const result = await studioCollection.deleteOne({ _id: new ObjectId(id) });
  res.json(result);
});

app.post("/bookings", varifyToken, async (req, res) => {
  try {
    const data = req.body ?? {};
    const studioId = toObjectId(data.studioId);

    if (!studioId) {
      return res
        .status(400)
        .json({ message: "A valid studio id is required." });
    }

    const userEmail =
      typeof data.userEmail === "string"
        ? data.userEmail.trim().toLowerCase()
        : "";
    const guestEmail =
      typeof data.email === "string" ? data.email.trim().toLowerCase() : "";
    const guestName =
      typeof data.name === "string" ? data.name.trim().slice(0, 120) : "";
    const date = typeof data.date === "string" ? data.date.trim() : "";
    const hours = Number(data.hours);
    const guests = Number(data.guests);
    const notes =
      typeof data.notes === "string" ? data.notes.trim().slice(0, 2000) : "";

    if (!EMAIL_PATTERN.test(userEmail) || !EMAIL_PATTERN.test(guestEmail)) {
      return res
        .status(400)
        .json({ message: "Please provide a valid email address." });
    }

    if (!guestName) {
      return res
        .status(400)
        .json({ message: "Please provide the guest name." });
    }

    const parsedDate = new Date(`${date}T00:00:00Z`);
    const isValidDate =
      /^\d{4}-\d{2}-\d{2}$/.test(date) &&
      !Number.isNaN(parsedDate.getTime()) &&
      parsedDate.toISOString().slice(0, 10) === date;

    if (!isValidDate) {
      return res
        .status(400)
        .json({ message: "Please choose a valid booking date." });
    }

    if (
      !Number.isFinite(hours) ||
      hours <= 0 ||
      hours > 24 ||
      !Number.isFinite(guests) ||
      guests < 1 ||
      !Number.isInteger(guests)
    ) {
      return res
        .status(400)
        .json({ message: "Invalid booking duration or guest count." });
    }

    const studio = await studioCollection.findOne({ _id: studioId });

    if (!studio) {
      return res
        .status(404)
        .json({ message: "This studio is no longer available." });
    }

    const capacity = parseAmount(studio.maxCapacity);

    if (capacity > 0 && guests > capacity) {
      return res
        .status(400)
        .json({ message: `This workspace fits up to ${capacity} guests.` });
    }

    const hourlyRate = parseAmount(studio.hourlyRate);
    const securityDeposit = parseAmount(studio.securityDeposit);
    const subtotal = hourlyRate * hours;
    const total = subtotal + securityDeposit;

    const booking = {
      studioId: studio._id.toString(),
      studioTitle: studio.title ?? "",
      studioImage: studio.imageUrl ?? "",
      studioLocation: studio.location ?? "",
      studioCategory: studio.category ?? "",
      hostName: studio.userName ?? "",
      hostEmail: studio.email ?? "",
      userEmail,
      userId: typeof data.userId === "string" ? data.userId : "",
      userName: typeof data.userName === "string" ? data.userName.trim() : "",
      name: guestName,
      email: guestEmail,
      date,
      hours,
      guests,
      hourlyRate,
      securityDeposit,
      subtotal,
      total,
      notes,
      status: "Pending",
      createdAt: new Date(),
    };

    const result = await bookingCollection.insertOne(booking);
    res.status(201).json({
      acknowledged: result.acknowledged,
      insertedId: result.insertedId,
      booking: { ...booking, _id: result.insertedId },
    });
  } catch (err) {
    console.error("Create booking error:", err);
    res.status(500).json({ message: "Could not save the booking." });
  }
});

app.get("/bookings", varifyToken, async (req, res) => {
  try {
    const email =
      typeof req.query.email === "string"
        ? req.query.email.trim().toLowerCase()
        : "";

    if (!EMAIL_PATTERN.test(email)) {
      return res
        .status(400)
        .json({ message: "A valid email query parameter is required." });
    }

    const result = await bookingCollection
      .find({ userEmail: email })
      .sort({ createdAt: -1 })
      .toArray();
    res.send(result);
  } catch (err) {
    console.error("Fetch bookings error:", err);
    res.status(500).json({ message: "Could not load bookings." });
  }
});

app.patch("/bookings/:id/cancel", async (req, res) => {
  try {
    const bookingId = toObjectId(req.params.id);

    if (!bookingId) {
      return res.status(400).json({ message: "Invalid booking id." });
    }

    const existing = await bookingCollection.findOne({ _id: bookingId });

    if (!existing) {
      return res.status(404).json({ message: "Booking not found." });
    }

    if (existing.status !== "Pending") {
      return res
        .status(409)
        .json({ message: "Only pending bookings can be cancelled." });
    }

    const cancelledAt = new Date();
    const result = await bookingCollection.updateOne(
      { _id: bookingId, status: "Pending" },
      { $set: { status: "Cancelled", cancelledAt } },
    );

    if (result.modifiedCount === 0) {
      return res
        .status(409)
        .json({ message: "Only pending bookings can be cancelled." });
    }

    res.json({
      matchedCount: result.matchedCount,
      modifiedCount: result.modifiedCount,
      booking: { ...existing, status: "Cancelled", cancelledAt },
    });
  } catch (err) {
    console.error("Cancel booking error:", err);
    res.status(500).json({ message: "Could not cancel the booking." });
  }
});

app.get("/", (req, res) => {
  res.send({ message: "Server is running fine!" });
});

app.listen(PORT, () => {
  console.log(`Server is running at ${PORT}`);
});

export default app;
