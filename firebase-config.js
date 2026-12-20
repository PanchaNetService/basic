// Firebase কনফিগ — শুধু এই ফাইলেই আপনার Firebase Console-এর মান বসান।
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";

export const firebaseConfig = {
  apiKey: "AIzaSyDNWQqNITAz1j222L4fZ3CL-YkT4Mldim4",
  authDomain: "basic-computer-1986b.firebaseapp.com",
  projectId: "basic-computer-1986b",
  storageBucket: "basic-computer-1986b.firebasestorage.app",
  messagingSenderId: "52619784779",
  appId: "1:52619784779:web:a3d646a5c4f50224c193ce"
};

export const app = initializeApp(firebaseConfig);
// অফলাইনেও ডাটা দেখা ও মার্ক বসানো যাবে; নেট এলে নিজে থেকে সিঙ্ক হবে
export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
});
export const auth = getAuth(app);
