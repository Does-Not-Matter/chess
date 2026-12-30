// firebase-config.js
// Modular Firebase SDK v13.5.1 (App + Realtime Database)
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import { getDatabase } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-database.js";

// Replace these values with your Firebase project's web app config
const firebaseConfig = {
  apiKey: "YOUR_API_KEY",
  authDomain: "YOUR_PROJECT.firebaseapp.com",
  databaseURL: "YOUR_DATABASE_URL",
  projectId: "YOUR_PROJECT_ID",
  storageBucket: "YOUR_PROJECT.appspot.com",
  messagingSenderId: "YOUR_SENDER_ID",
  appId: "YOUR_APP_ID"
};

// Detects whether real credentials have been filled in yet
export const isFirebaseConfigured =
  Boolean(firebaseConfig.databaseURL) &&
  !firebaseConfig.databaseURL.includes("YOUR_DATABASE_URL");

let db = null;

if (isFirebaseConfigured) {
  const app = initializeApp(firebaseConfig);
  db = getDatabase(app);
}

export { db };
