// Rafan safety: warns on single scam signals, locks only when several appear together.
// Unlock is never automatic. Only a human support agent can do it.

const SCAM_PATTERNS = [
  /\b(otp|ওটিপি|পিন নম্বর|pin code|পাসওয়ার্ড|password)\b/i,
  /(bkash|বিকাশ|nagad|নগদ|rocket|রকেট).{0,40}(পাঠান|পাঠাও|send|transfer)/i,
  /(টাকা|money|টপ আপ|top up).{0,30}(পাঠান|পাঠাও|send|জমা)/i,
  /(লটারি|lottery|পুরস্কার|prize).{0,60}(জিতেছেন|জিতেছ|won|claim)/i,
  /(অ্যাকাউন্ট|account).{0,30}(বন্ধ|blocked|suspend).{0,40}(এখনই|এখুনি|immediately|now)/i,
  /(সবাইকে|সব কন্টাক্টে|all contacts|everyone).{0,40}(মেসেজ|message|পাঠান|send)/i,
];

const ABUSE_W
