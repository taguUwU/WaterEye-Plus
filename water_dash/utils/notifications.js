import Constants from 'expo-constants';
import { Platform } from 'react-native';

// expo-notifications 這個套件只要被 import，在 Android 版 Expo Go（SDK 53+）
// 就會嘗試自動註冊遠端推播 token 而直接崩潰（該功能已從 Expo Go 移除）。
// 所以在這個環境下完全不載入這個套件，本地通知功能會安靜地停用，不影響其他功能。
// 另外本地通知在網頁版（Platform.OS === 'web'）本來就不支援，呼叫會印出
// 「not available on web」的警告，一樣直接跳過不載入，網頁版開發時不會再跳這個警告。
// Constants.appOwnership 判斷 Expo Go 這件事在新版 SDK 已經不完全可靠
// （文件上標成 deprecated，實測也遇過在 Expo Go 裡回傳不是 'expo' 的情況），
// 所以多加 executionEnvironment === 'storeClient' 一起判斷，盡量提高命中率。
const isExpoGo =
  Constants.appOwnership === 'expo' || Constants.executionEnvironment === 'storeClient';
const isUnsupportedEnvironment = Platform.OS === 'web' || (Platform.OS === 'android' && isExpoGo);

let Notifications = null;

if (!isUnsupportedEnvironment) {
  try {
    // eslint-disable-next-line global-require
    Notifications = require('expo-notifications');

    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowAlert: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    });
  } catch (error) {
    // 保險機制：萬一上面的環境判斷還是漏掉某種情況（例如偵測失準），
    // 這裡 require 原生模組失敗時改成安靜停用通知功能，而不是讓整個 App 崩潰。
    console.warn('[notifications] 無法載入 expo-notifications，本地通知功能停用:', error?.message);
    Notifications = null;
  }
}

export async function requestNotificationPermission() {
  if (!Notifications) return false;

  const { status: existingStatus } = await Notifications.getPermissionsAsync();
  let finalStatus = existingStatus;

  if (existingStatus !== 'granted') {
    const { status } = await Notifications.requestPermissionsAsync();
    finalStatus = status;
  }

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('water-alerts', {
      name: '水質異常提醒',
      importance: Notifications.AndroidImportance.HIGH,
    });
  }

  return finalStatus === 'granted';
}

export async function sendWaterQualityAlert(title, body) {
  if (!Notifications) return;

  await Notifications.scheduleNotificationAsync({
    content: { title, body },
    trigger: null,
  });
}