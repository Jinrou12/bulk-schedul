# YouTube Bulk Scheduler & Draft Studio (`bulk-schedul`)

កម្មវិធីគ្រប់គ្រង និងកំណត់ម៉ោងបង្ហោះវីដេអូ YouTube រួមគ្នាដោយស្វ័យប្រវត្តិ (YouTube Bulk Scheduler & Metadata Studio) បង្កើតឡើងដោយប្រើ **Next.js 16 (App Router)**, **React 19**, **NextAuth.js**, និង **YouTube Data API v3**។

---

## ✨ មុខងារថ្មីៗដែលបានកែលម្អ (Key Improvements)

1. **⏱️ Smart Auto-Scheduler (កំណត់ម៉ោងបង្ហោះស្វ័យប្រវត្តិ)**
   - **Daily Time Slots**: កំណត់ម៉ោងបង្ហោះប្រចាំថ្ងៃ (ឧ. `09:00, 18:00`) និងជ្រើសរើសថ្ងៃក្នុងសប្ដាហ៍ (`Sun..Sat`)។
   - **Fixed Interval**: កំណត់គម្លាតម៉ោង ឬថ្ងៃរវាងវីដេអូនីមួយៗ (ឧ. រៀងរាល់ `4 ម៉ោង` ឬ `2 ថ្ងៃ` ម្ដង)។
   - **Queue Ordering**: តម្រៀបលំដាប់វីដេអូតាមថ្ងៃបង្ហោះ (ចាស់ទៅថ្មី / ថ្មីទៅចាស់), ចំណងជើង (`A → Z`), ឬផ្លាស់ប្ដូរលំដាប់ដោយផ្ទាល់។
   - **Conflict & Past-Date Detection**: ព្រមានដោយស្វ័យប្រវត្តិនៅពេលមានវីដេអូជាន់ម៉ោងគ្នា ឬកំណត់ម៉ោងនៅក្នុងអតីតកាល។

2. **✏️ Bulk Metadata & Tags Editor (កែចំណងជើង ពិពណ៌នា និង Tags រួមគ្នា)**
   - បន្ថែម Prefix / Suffix ឬ Find & Replace លើចំណងជើងវីដេអូរួមគ្នា ដោយគាំទ្រការដាក់លេខរៀងស្វ័យប្រវត្តិ `{n}` (1, 2, 3...) និង `{0n}` (01, 02, 03...)។
   - បន្ថែម ឬជំនួស Description និង Tags រួមគ្នា។
   - ប្ដូរស្ថានភាព Privacy (`Private Draft`, `Unlisted`, `Public`) និង `Made for Kids` រួមគ្នា។

3. **📊 3 View Modes (Grid, Table, Calendar Timeline)**
   - **Grid View**: បង្ហាញកាតវីដេអូ រយៈពេលវីដេអូ ស្លាកសម្គាល់ **YouTube Shorts (≤60s)** និងប៊ូតុងបន្ថែមថ្ងៃរហ័ស (`+1d`, `+1w`)។
   - **Table View**: តារាងកែសម្រួលរហ័សសម្រាប់វីដេអូច្រើនក្នុងពេលតែមួយ។
   - **Calendar View**: មើលកាលវិភាគបង្ហោះវីដេអូតាមថ្ងៃនីមួយៗ។

4. **📄 CSV Export / Import & Interactive Demo Mode**
   - ទាញយកតារាងកាលវិភាគជាឯកសារ **CSV** ឬចម្លងបញ្ជីកាលវិភាគ (Copy Summary)។
   - នាំចូល (Import) កាលវិភាគពី CSV (`id,publishAt_ISO,title`)។
   - **Demo Mode**: អាចសាកល្បងមុខងារទាំងអស់ភ្លាមៗដោយមិនចាំបាច់មាន Google OAuth keys។
   - គាំទ្រពីរភាសា (**ភាសាខ្មែរ / English**)។

---

## 🚀 របៀបដំឡើង និងប្រើប្រាស់ (Getting Started)

### 1. ដំឡើង Packages
```bash
npm install
```

### 2. កំណត់ Environment Variables (`.env.local`)
ចម្លងឯកសារ `.env.example` ទៅជា `.env.local` ហើយបំពេញ Google OAuth credentials របស់អ្នក៖

```bash
cp .env.example .env.local
```

នៅក្នុង [Google Cloud Console](https://console.cloud.google.com/):
1. បើកដំណើរការ **YouTube Data API v3**។
2. បង្កើត **OAuth 2.0 Client ID** (Web application)។
3. បន្ថែម Authorized redirect URI:
   `http://localhost:3000/api/auth/callback/google`

### 3. ដំណើរការ Development Server
```bash
npm run dev
```
បើក [http://localhost:3000](http://localhost:3000) នៅក្នុង Browser។ (ប្រសិនបើមិនទាន់ដាក់ Google OAuth keys ទេ អ្នកអាចចុច **"សាកល្បងមុខងារទាំងអស់ (Demo Mode)"** ដើម្បីប្រើប្រាស់សាកល្បងបានភ្លាមៗ!)
