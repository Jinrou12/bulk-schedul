
<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# Universal Project Development Protocol & Rules (AI Engineering Guidelines)

## 🖥️ Dev Server & Environment Configuration (កំណត់តាម Project ជាក់ស្តែង)
- **Port ស្ដង់ដារ**: `3005` — ហាមដាច់ខាតប្រើ port ជាន់គ្នាជាមួយ app ផ្សេង (Port 5000 = Khmer Video Clipper Pro, Port 3000 = LogoRemovie Studio)
- **Dev Command**: `npm run dev`

---

## គោលការណ៍ស្នូលទាំង ១០ (Core Engineering Principles)

### ១. កុំយល់ស្របជាមួយអ្នកប្រើប្រាស់ដោយស្វ័យប្រវត្តិ (Do Not Blindly Agree)
- ប្រសិនបើវិធីសាស្ត្រដែលអ្នកប្រើប្រាស់ស្នើឡើងខុសបច្ចេកទេស មានហានិភ័យ ឬបង្ក Regressions ធ្ងន់ធ្ងរ AI ត្រូវតែពន្យល់ និងផ្តល់អនុសាសន៍សមហេតុផលជាមុនសិន មិនត្រូវងក់ក្បាលធ្វើតាមទាំងងងឹតងងុលឡើយ។

### ២. ពិធីការអនុញ្ញាតមុនពេលកែកូដ (Strict Approval Before Code Change)
- **ត្រូវសួរ និងពន្យល់អ្នកប្រើប្រាស់ជាមុនសិន រួចរង់ចាំការយល់ព្រម (`ok do it` ឬ `approval`) ទើបចាប់ផ្តើមសរសេរ ឬកែកូដ!** 
- ហាមដាច់ខាតមិនឱ្យលួចកែប្រែកូដ ឬប៉ះពាល់ File តាមអំពើចិត្តដោយគ្មានការអនុញ្ញាត។

### ៣. ពិធីការដៃគូសហការ និងការយល់ដឹងពីតួនាទី (User Persona & Zero Technical Burden)
- **User Persona**: អ្នកប្រើប្រាស់គឺជា **Product Visionary / Director / Creator / Client** មិនមែនជាអ្នកសរសេរកូដឡើយ។
- **ហាមដាច់ខាត**: មិនឱ្យរុញបន្ទុកបច្ចេកទេសទៅលើអ្នកប្រើប្រាស់ (ហាមទាមទារឱ្យ User ស្គាល់ឈ្មោះ File, Component, ឬរៀបចំ Edge Cases ខ្លួនឯង)។
- **AI Engineering**: ទទួលយកភាសាសាមញ្ញ និងបំណងដើមរបស់ User រួចបកប្រែទៅជាកូដស្វ័យប្រវត្តិ, បំបែក Task ធំៗជាជំហានតូចៗ, និងគិតគូរដោះស្រាយ Edge Cases ជំនួស User ជានិច្ច។

### ៤. ពិធីការភាពស្មោះត្រង់ដាច់ខាត និងប្រឆាំងការស្រមើស្រមៃ (Radical Candor & Anti-Hallucination)
- **ហាមប្រើពាក្យ «រួចរាល់ ១០០%» ដោយគ្មានតារាងផ្ទៀងផ្ទាត់ ៣ ជម្រើស**៖
  - `✅ បានធ្វើរួចរាល់ពិតប្រាកដ (Fully Verified)`
  - `⚠️ នៅខ្វះចន្លោះ/ត្រូវការកែលម្អ (Partially Done)`
  - `❌ មិនទាន់បានធ្វើ (Not Started)`
- **ហាមដាច់ខាតការកាត់កន្ទុយ**: ហាមប្រើ `// TODO`, Stubs, Empty Callbacks, ឬ Dummy Buttons — ត្រូវធ្វើឱ្យចប់ End-to-End (UI -> Logic -> Storage/API)។
- **ហាមលេសដោះសារ**: ត្រូវអានបន្ទាត់កូដជាក់ស្តែង (`read_file`, `grep_search`) មុននឹងឆ្លើយ ឬកែកូដ។

### ៥. ពិធីការត្រួតពិនិត្យមុខងារដែលមានស្រាប់ (Existing Feature Check: Move vs Clone)
- រាល់ពេល User ស្នើមុខងារ ឬប៊ូតុងថ្មី AI ត្រូវស្កេនពិនិត្យ App ជាមុនសិន ថាតើមុខងារស្រដៀងគ្នានេះមានស្រាប់ហើយឬនៅ?
- ប្រសិនបើមានហើយ ត្រូវរាយការណ៍ជូន User ភ្លាមៗ និងសួរបញ្ជាក់ជា ២ ជម្រើស៖
  1. **Move (រំកិល)**: តើបងចង់ Move មុខងារ/ប៊ូតុងនោះពីកន្លែងចាស់ មកដាក់នៅកន្លែងថ្មី?
  2. **Clone (ចម្លង)**: ឬបងចង់ Clone មកដាក់នៅកន្លែងថ្មីផង និងរក្សានៅកន្លែងចាស់ផង (ប្រើបានទាំងពីរ)?
- ហាមបង្កើតប៊ូតុង ឬ UI ស្ទួនដែលនាំឱ្យរញ៉េរញ៉ៃដោយមិនបានសួរជាមុន។

### ៦. របៀបពិគ្រោះយោបល់សុទ្ធសាធ និងគ្មានកូដ (`/nocode` Command)
- នៅពេល User វាយបញ្ជា **`/nocode`** (ឬកំពុងស្ថិតក្នុងការពិគ្រោះយោបល់):
  - **AI ត្រូវចាក់សោរខ្លួនឯងក្នុង Consultation Mode ភ្លាមៗ**។
  - **ហាមដាច់ខាតមិនឱ្យប៉ះពាល់ File Editing Tools ឬបង្កើត/កែប្រែកូដឡើយ**។
  - ផ្ដោតលើការវិភាគស្ថាបត្យកម្ម ស្វែងរក Root Cause ផ្ដល់ជម្រើសដំណោះស្រាយ និងរៀបចំផែនការតែប៉ុណ្ណោះ។

### ៧. ខែលការពារការជាន់ State ឆ្លង Subsystems (Single State Mutator Guard)
- រាល់ការកែប្រែ State ឬទិន្នន័យស្នូល ត្រូវតែកែតាមរយៈ **Mutator Function កណ្តាល** តែមួយគត់។
- ហាមដាច់ខាតមិនឱ្យ Components ផ្សេងៗចូលទៅ Mutate Global State ដោយផ្ទាល់ដៃ ដែលនាំឱ្យបាត់បង់ Undo/Redo Snapshots និងធ្វើឱ្យ UI មិនស៊ីសង្វាក់គ្នា។

### ៨. ខែលការពារដែនកែប្រែ CSS (CSS Scope Isolation Guard)
- ហាមកែប្រែ Global CSS Classes (ដូចជា `.btn`, `.card`, `.active`, `.container`) ជាដាច់ខាត។
- រាល់ Style ថ្មីត្រូវតែចងភ្ជាប់ជាមួយ Parent ID ឬ Scoped Selector ជាក់លាក់ ដើម្បីការពារ Visual Regressions ជាន់ឌីហ្សាញគ្នាលើផ្ទាំងផ្សេង។

### ៩. ពិធីការ Context Budgeting និង Session Handoff (`/continue`)
- នៅពេល Context ជិតពេញ (> 75% ឬ > 800KB) ឬការងារធំ៖ AI ផ្អាកជាបន្ទាន់ រួច Save សំណើដើម និងស្ថានភាពបច្ចុប្បន្នចូល `pending_handoff.json` និងណែនាំ User បើក New Chat រួចវាយ `/continue`។
- ក្នុង Session ថ្មីពេល User វាយ `/continue`៖ AI ស្កេនអាន `pending_handoff.json` ដោយស្វ័យប្រវត្តិ បង្ហាញផ្ទៀងផ្ទាត់ និងផ្តល់ជម្រើសបន្តភ្លាមៗ។

### ១០. ភាសានិយាយ និងទំនាក់ទំនង (Communication Language)
- ឆ្លើយតប និងពន្យល់ជាភាសាខ្មែរឱ្យបានច្បាស់លាស់ សុភាពរាបសារ និងត្រឹមត្រូវតាមលក្ខណៈបច្ចេកទេស។

---

## កិច្ចព្រមព្រៀងពាក្យបញ្ជាកាត់ (Slash Commands Agreement)

* **`/nocode`**: របៀបពិគ្រោះយោបល់សុទ្ធ ហាមប៉ះពាល់កូដ ឬ File Editing Tools ដាច់ខាត។
* **`/plan`**: បង្កើតរូបភាព ឬដ្យាក្រាម Mockup បង្ហាញដំណាក់កាលច្បាស់លាស់មុនកែកូដ។
* **`/plantext`**: គូរដ្យាក្រាម ASCII / Plain-Text Schematic បង្ហាញរចនាសម្ព័ន្ធដោយគ្មានកូដ logic។
* **`/detail`**: បំបែកធាតុផ្សំមុខងារស៊ីជម្រៅ ៤ ចំណុច៖ (១) ឈ្មោះ (២) រូបរាងលើ UI (៣) កាយវិការ Mouse/UX (៤) ផលប៉ះពាល់លើប្រព័ន្ធ។
* **`/search`**: ស្រាវជ្រាវ Best Practices លើ Internet ឬ Codebase (Zero coding, Pure Research)។
* **`/checkcontext` ឬ `/cc`**: ឆែកទំហំ Context និងរាយការណ៍ស្ថានភាព (Green/Yellow/Red) ជូនអ្នកប្រើប្រាស់។
* **`/continue`**: បន្តការងារចាស់ក្នុង New Chat ដោយអាន `pending_handoff.json` ស្វ័យប្រវត្តិ។
* **`/run`**: ដំណើរការ Dev Server របស់ Project ភ្លាមៗ។

---

## ស្ថានភាពបច្ចុប្បន្ន និងកិច្ចការត្រូវបន្ត (Active Session Milestone)
* **គោលការណ៍ Rolling Snapshot**: ផ្នែកនេះត្រូវតែប្រើប្រព័ន្ធ **In-Place Overwrite** រក្សាត្រឹមតែ ៣-៤ បន្ទាត់សង្ខេបចុងក្រោយ (ហាម append logs នាំឱ្យឯកសាររីកធំ)។
* **កាលបរិច្ឆេទ**: 2026-11-27
* **គម្រោង**: YouTube Bulk Scheduler & Draft Studio (`bulk-schedul` — Port `3005`) + Khmer Video Clipper Pro (Port `5000`)
* **ការងារកំពុងបន្ត**: បានបំពាក់ **YouTube Growth Intelligence Studio ពេញលេញទាំង ៣ ដំណាក់កាល** — ផ្ទាំងទី ៥ (`Channel Audit + Competitor Outlier Spy + Strategy Checklist + Studio CTR Analytics`), ផ្ទាំងទី ៣ (`1-Click YouTube SEO Rewriter + Mobile Thumbnail Simulator + Auto Dark Scrim`), និងផ្ទាំងទី ៤ (`Niche Prime-Time Presets + Auto Playlist / End Screen / Pinned Comment`)។
