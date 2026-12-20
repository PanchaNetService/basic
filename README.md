# Exam Marks Entry (PWA)

## One-time setup
1. Firebase Console: create Firestore Database; enable Authentication -> Email/Password; add your teacher user; turn off sign-up.
2. Paste `firestore.rules` into Firestore -> Rules and Publish.
3. Add your site domain to Authentication -> Settings -> Authorized domains.
4. Host this folder on GitHub Pages or Netlify (HTTPS is required for the camera).

## Workflow
1. Batches tab: create batches with seats and exam date.
2. Add students one by one or import Excel (Excel tab, demo template included).
3. Batches tab -> "Issue admit" lets students download cards from the separate student portal.
4. Exam day: Scan tab. Each scan beeps, marks the student Present and opens the marks form (MCQ, Practical = Word + Excel + PPT, Viva).
5. Results tab: set full marks and pass conditions (tick = compulsory subject), view Pass/Fail/Absent, export to Excel.
