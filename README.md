# Exam Marks Entry (PWA)

## One-time setup
1. Firebase Console: create a Firestore Database and enable Authentication -> Email/Password.
2. Keep "Enable create (sign-up)" ON (Authentication -> Settings -> User actions). The app uses it to create team accounts. It is safe: without a role record nobody can read or write any data.
3. Paste `firestore.rules` into Firestore -> Rules and Publish.
4. Add your site domain to Authentication -> Settings -> Authorized domains.
5. Host this folder on GitHub Pages or Netlify (HTTPS is required for the camera).

## First admin (owner) - one tap
1. Publish the latest `firestore.rules` (Firestore -> Rules).
2. Create your own user in Authentication -> Users (email + password) and log in to the app.
3. Tap the big "Make me Admin" button. This works only once - after that nobody else can claim it. Do it before sharing the site link.

## Roles
- Admin: everything - batches, students, Excel import/export, admit cards, results settings, team management, bulk delete.
- Editor: scan, mark attendance, update results (marks). Cannot add/edit/delete students, batches or settings. This is enforced by the Firestore rules, not only hidden in the app.
- Admin -> Admin tab -> "Add a team member" creates Editor or Admin accounts. "Remove" cancels a person's access.

## Deleting data (Admin)
- Students tab -> Select: tick students, then "Delete marks" or "Delete students".
- Admin tab -> Danger zone: delete all marks, reset attendance, delete all students, or delete everything (type DELETE to confirm).

## Workflow
1. Batches tab: create batches with seats and exam date.
2. Add students one by one or import Excel (Excel tab, demo template included).
3. Batches tab -> "Issue admit" lets students download cards from the separate student portal.
4. Exam day: Scan tab. Each scan beeps, marks the student Present and opens the marks form (MCQ, Practical = Word + Excel + PPT, Viva).
5. Results tab: set full marks and pass conditions, view Pass/Fail/Absent, export to Excel.
