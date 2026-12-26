export function getAuthErrorMessage(error) {
  const code = error && error.code ? error.code : '';
 
  const messages = {
    'auth/invalid-email': 'Email 格式不正確',
    'auth/user-disabled': '這個帳號已被停用',
    'auth/user-not-found': '找不到這個帳號，請確認 Email 是否正確',
    'auth/wrong-password': '密碼錯誤，請再試一次',
    'auth/invalid-credential': '帳號或密碼錯誤',
    'auth/email-already-in-use': '這個 Email 已經被註冊過了',
    'auth/weak-password': '密碼強度不足，至少需要 6 個字元',
    'auth/network-request-failed': '網路連線異常，請檢查網路狀態',
    'auth/too-many-requests': '嘗試次數過多，請稍後再試',
    'auth/popup-closed-by-user': '登入視窗已關閉，請再試一次',
  };
 
  return messages[code] || '發生未知錯誤，請稍後再試';
}