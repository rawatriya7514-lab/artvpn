# ArtVPN — Android APK Build Guide

ArtVPN को Android APK में बदलने के लिए **Capacitor** का उपयोग करें। यह वेब ऐप को नेटिव Android WebView ऐप में रैप करता है।

## स्टेप 1: आवश्यक सॉफ़्टवेयर

निम्नलिखित किसी भी मशीन (Windows/macOS/Linux) पर इंस्टॉल करें:

- **Android Studio** (SDK + Build Tools + emulator/device)
- **Node.js** (≥18)
- **npm** या **yarn**

## स्टेप 2: प्रोजेक्ट क्लोन करें

```bash
git clone https://github.com/rawatriya7514-lab/artvpn.git
cd artvpn
```

## स्टेप 3: बैकेंड URL अपडेट करें

`capacitor.config.json` में अपने रियल बैकेंड URL डालें:

```json
{
  "server": {
    "url": "https://your-backend-domain.com",
    "cleartext": false
  }
}
```

अगर लोकल टेस्ट कर रहे हैं तो `http://192.168.x.x:3001` डालें।

## स्टेप 4: Capacitor एंड्रॉइड प्लेटफॉर्म जोड़ें

```bash
npm install
npx cap add android
```

## स्टेप 5: वेब एसेट्स सिंक करें

```bash
npx cap copy android
npx cap sync android
```

## स्टेप 6: Android Studio से बिल्ड करें

```bash
npx cap open android
```

फिर Android Studio में:
1. **Build → Build Bundle(s) / APK(s) → Build APK(s)**
2. APK यहाँ सेव होगा: `android/app/build/outputs/apk/debug/app-debug.apk`
3. रिलीज़ APK के लिए: **Build → Generate Signed Bundle / APK**

## स्टेप 7: डिवाइस पर इंस्टॉल करें

```bash
adb install android/app/build/outputs/apk/debug/app-debug.apk
```

## स्टेप 8: बैकेंड चलाएँ

असल VPN कनेक्टिविटी के लिए बैकेंड सर्वर चलना ज़रूरी है:

```bash
cd backend
npm install
npm start   # पोर्ट 3001 पर
```

## स्टेप 9: सर्वर कॉन्फ़िगर करें

`backend/servers.json` में प्लेसहोल्डर IPs/कीज़ को अपने रियल VPS नोड्स से रिप्लेस करें। बिना रियल WireGuard सर्वर के, ऐप केवल डेमो मोड में काम करेगा।

## PWA विकल्प (बिना APK बिल्ड के)

अगर APK बिल्ड नहीं करना चाहते, तो सीधे वेबसाइट खोलें:

```
https://rawatriya7514-lab.github.io/artvpn/
```

फिर Chrome में **"Add to Home screen"** करें — ऐप होम स्क्रीन आइकॉन के साथ इंस्टॉल हो जाएगा।

---

## समस्या समाधान

| समस्या | समाधान |
|--------|---------|
| `npx cap add android` फेल | Android Studio इंस्टॉल है कि नहीं चेक करें; `ANDROID_HOME` एनवायरमेंट वेरिएबल सेट करें |
| वेब पेज लोड नहीं होता | `capacitor.config.json` में सही सर्वर URL डालें |
| कनेक्शन एरर | बैकेंड सर्वर चल रहा है कि नहीं चेक करें; फायरवॉल पोर्ट 3001 खुला है कि नहीं |
| साइन किया गया APK चाहिए | Android Studio में keystore बनाएं और Generate Signed APK चुनें |
