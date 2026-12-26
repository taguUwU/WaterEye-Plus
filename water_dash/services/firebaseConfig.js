import { initializeApp, getApps, getApp } from 'firebase/app';
import { initializeAuth, getAuth, getReactNativePersistence } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import AsyncStorage from '@react-native-async-storage/async-storage';
 
// 請把下面換成你 Firebase 主控台「專案設定 → 一般 → 你的應用程式」裡的設定值
const firebaseConfig = {

  apiKey: "AIzaSyAZJ8hRL3zVk_UAPDK1eJO2Dwc6GJLMQUc",

  authDomain: "water-new-app.firebaseapp.com",

  projectId: "water-new-app",

  storageBucket: "water-new-app.firebasestorage.app",

  messagingSenderId: "556936784210",

  appId: "1:556936784210:web:3ce561a91d0a1c62d4728b",

  measurementId: "G-20JMWTNJKJ"

};

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();
 
let auth;
try {
  auth = initializeAuth(app, {
    persistence: getReactNativePersistence(AsyncStorage),
  });
} catch (error) {
  auth = getAuth(app);
}
 
const db = getFirestore(app);
 
export { app, auth, db };