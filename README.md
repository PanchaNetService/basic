# পরীক্ষার মার্ক এন্ট্রি (PWA)

## সেটআপ (একবারই)
1. Firebase Console → নতুন প্রজেক্ট → Firestore Database তৈরি করুন।
2. Authentication → Sign-in method → Email/Password চালু করুন। Users ট্যাবে নিজের (শিক্ষকের) ইমেইল+পাসওয়ার্ড দিয়ে ইউজার যোগ করুন।
   Authentication → Settings → User actions থেকে "Enable create (sign-up)" বন্ধ রাখুন।
3. Project settings → Your apps → Web app থেকে config কপি করে `firebase-config.js` এ বসান।
4. Firestore → Rules এ `firestore.rules` ফাইলের লেখা পেস্ট করে Publish করুন।
5. Authentication → Settings → Authorized domains এ আপনার `username.github.io` / Netlify ডোমেইন যোগ করুন।
6. ফোল্ডারটি GitHub Pages বা Netlify তে আপলোড করুন (HTTPS লাগবে, নইলে ক্যামেরা চলবে না)।

## ফোনে ইনস্টল
- Android Chrome: মেনু → "Install app" / "Add to Home screen"
- iPhone Safari: Share → "Add to Home Screen"

## অ্যাডমিট কার্ড
অ্যাডমিট কার্ডে এমন QR/বারকোড থাকতে হবে যার ভেতরের লেখা স্টুডেন্টের Roll। (Roll, `?roll=১০০১` বা JSON `{"roll":"1001"}` — তিনটিই চলবে।)
