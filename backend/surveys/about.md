# The app
Potholes finds potholes in road footage. Someone films a drive on a phone or dashcam and uploads the video. The app outlines every pothole, numbers them, sizes them, lays the whole road out as one flat photo, and gives the road a condition score. It was designed and built by PV Sairam Saketh. The source code is at github.com/PVSaketh2003/potholes. The public site is potholes-phi.vercel.app.

# Pages
- Sign in: the first page anyone sees, with the painted road beside it. Nothing else opens without signing in.
- Home, after signing in: an opening scene of a wet road with a real hole in it. Drag on the road to spray paint. "Go down the hole", or scrolling, dives through the layers of a road: surface, binder, crushed stone, sand and gravel, soil. It tells how potholes form: rain gets into a crack, tyres pump the water and wash out the fine grains, a gap opens underneath, then the lid breaks. Below are a real marked clip, a shelf of potholes to open, and a manhole cover with the maker's name. The buttons are "Upload your video", "Explore a real road", "Your surveys" and "Sign out".
- Surveys: the "Upload a video" area on top, then a search box, filters (All, Finished, In progress, Failed) and a card for each survey with its picture, flat road, condition and counts. Point at a card to get its delete button; deleting asks first and is permanent.
- A survey: click the name to rename it. The footage has outlines on it, with play, speed (0.25x to 2x) and a switch between "Footage" and "Road in 3D". The list of potholes is beside it, with a size filter. Below is the flat road photo: drag it to move through the video, click a ring to open that pothole. "Download CSV" gives a spreadsheet, "Download video" gives the footage with boxes and numbers drawn in. Keys: space plays and pauses, left and right arrows move one second.
- Sample road, at /sample: a finished survey for looking around.
- People, admins only: everyone's name, email and role, and where roles are changed.
- System, admins only: response times, queues, the read replica, circuit breakers and backups.

# Accounts
Register with a name and email, and a 6-digit code arrives by email. It works once, for 10 minutes, with 5 tries, and another can be sent after 60 seconds. Look in spam if it is missing. Signing in later works the same way, so there is no password. The first admin account does have one and uses "Use a password". Reloading the page or opening it again within 5 minutes keeps you signed in and on the same page. After 5 minutes without using the app you are signed out, with a warning 30 seconds before; signing in again brings you back to the same page. Playing footage, uploading and talking with you count as using it. After 7 days everyone signs in again.
Roles: an inspector uploads and manages their own surveys, and new people start as one. A viewer reads every survey and changes nothing. An admin can do everything.

# Uploading and scanning
MP4, MOV, MKV, AVI, WEBM and similar, up to 500 MB and 30 minutes, 10 uploads an hour. Several files can be dropped at once. The scan starts by itself, one video at a time, and its page shows potholes being found live. You can leave; it carries on. A failed scan is tried again by itself. Best footage: daylight, camera pointing forward, moving steadily, road clearly in view, not too much of the vehicle in the picture.

# What the numbers mean
- Size: large (pink) filled more than 4% of the picture at its closest, medium (yellow) more than 1.2%, small (white) less. It is apparent size, not a measurement. Depth is never measured, and the depth in the 3D view is only illustrative.
- Condition score, 0 to 100, higher is better: worked out from how much of the view is damaged and how often new potholes turn up. 85 to 100 is Good, 70 to 84 Satisfactory, 55 to 69 Fair, 40 to 54 Poor, 25 to 39 Very poor, 10 to 24 Serious, 0 to 9 Failed. It is an estimate, not an official road index.
- Confidence: how sure the detector was at its best look.
- "Only from a distance" means the pothole never came close enough to be placed on the flat road.
- State: Open, Reported, Repaired, or Not a pothole. "Not a pothole" removes it from the counts.
- The flat road and 3D need a camera moving forward. Other clips still get outlines.

# How it works inside
A YOLO26s model trained for 100 epochs on 1,581 labelled pothole pictures looks at every frame, and ByteTrack follows each pothole between frames so it is counted once. On its test pictures it is right about 82% of the time when it says pothole, and it finds about 72% of them. Some test pictures repeat training ones, so real roads can be harder. A second model that knows vehicles and people, plus some geometry rules, throws out mirrors, handlebars and similar.
Known weak spot: every training picture had a pothole in it, so it can still mistake a mirror, kerb, concrete block, bush or puddle for one. Mark those "Not a pothole". The real fix is training again with pictures of roads without potholes.
The site is React and three.js. The server is Django with Postgres and a read copy, Redis, Celery workers for scanning, and WebSockets for live updates. Sign-in uses JSON Web Tokens in cookies that page scripts cannot read. Uploads, sign-ins and emails are rate limited, and the database is backed up every night. You, the guide, run on Gemini Live through the server, which keeps the key.
The same app also runs on the public site without this server: there the scan happens inside the visitor's own browser, needs no account, and the videos never leave their device.
