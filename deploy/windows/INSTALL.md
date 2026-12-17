# התקנת מבט על שרת Windows (רשת סגורה)

התקנה חד־פעמית, בלי אינטרנט ובלי Docker. כל מה שצריך נמצא בתיקייה הזו.

## מה יש בחבילה

| תיקייה / קובץ | מה זה |
|---|---|
| `installers\` | מתקיני Python 3.12 ו־PostgreSQL 16 הרשמיים ל־Windows x64 (חתומים על ידי היצרנים) |
| `lib\` | הספריות של המערכת, בגרסת Windows. כל קוד ה־Python שלהן נמצא בקובץ טקסט אחד: `lib\python-sources.txt` |
| `backend\`, `db\` | קוד המערכת וההגדרה של מסד הנתונים |
| `web\` | ממשק המשתמש. השרת של מבט מגיש אותו בעצמו, בלי IIS |
| `launch.py`, `libpack.py` | הפעלת השרת |
| `install.ps1`, `uninstall.ps1` | התקנה והסרה |
| `MANIFEST.txt` | כל קובץ בחבילה עם הגודל וה־SHA-256 שלו. ההתקנה בודקת שאף קובץ לא השתנה בדרך |

## דרישות

- Windows Server 2016 ומעלה (או Windows 10/11), 64 ביט.
- הרשאות מנהל (Administrator).
- 2 GB זיכרון פנוי ו־5 GB דיסק לפחות. את תיקיית הגיבויים כדאי לשים על דיסק אחר.

## התקנה

1. מעתיקים את התיקייה לשרת, למשל ל־`D:\MABAT-bundle`.
2. פותחים PowerShell כמנהל (Run as Administrator) ומריצים:

```powershell
cd D:\MABAT-bundle
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

3. ההתקנה מבקשת סיסמה למשתמש `admin` של מבט (לפחות 8 תווים).
4. בסוף מופיעה כתובת, למשל `http://SERVER01`. פותחים אותה בדפדפן מכל עמדה ברשת ונכנסים עם `admin`.
5. משם: הגדרות → משתמשים (משתמש לכל אדם), ומתארים (יחידות, אתרים, כלים, אנשים).

ההתקנה מבצעת את הצעדים האלה. אם צעד נכשל, אפשר להריץ אותה שוב: מה שכבר בוצע מדולג.

1. בדיקת החבילה מול `MANIFEST.txt`.
2. העתקה ל־`C:\MABAT`.
3. התקנת Python בתוך `C:\MABAT\python`. היא לא נוספת ל־PATH ולא משפיעה על תוכנות אחרות.
4. התקנת PostgreSQL 16 כשירות Windows (`postgresql-x64-16`). הנתונים נשמרים ב־`C:\MABAT\pgdata`, והשירות מאזין למחשב הזה בלבד. סיסמת המנהל של PostgreSQL נשמרת בקובץ `C:\MABAT\postgres-superuser.txt`, שרק מנהלים יכולים לקרוא.
5. יצירת מסד הנתונים `mabat` ומשתמש שלו, וכתיבת קובץ ההגדרות `C:\MABAT\.env` עם סיסמאות אקראיות. גם הקובץ הזה נגיש למנהלים בלבד.
6. יצירת הטבלאות והמשתמש `admin`.
7. משימה מתוזמנת (Scheduled Task) בשם `MABAT`, שמפעילה את השרת בכל עליית מחשב ומפעילה אותו מחדש אחרי תקלה. בנוסף, כלל חומת אש לפורט.

### אפשרויות

| פרמטר | ברירת מחדל | מתי |
|---|---|---|
| `-InstallDir` | `C:\MABAT` | תיקייה אחרת |
| `-Port` | `80` | הפורט כבר תפוס, למשל על ידי IIS: `-Port 8080` |
| `-BackupDir` | `C:\MABAT\backups` | גיבויים לדיסק אחר: `-BackupDir E:\MABAT-backups` |
| `-PgDataDir` | `C:\MABAT\pgdata` | מסד הנתונים לדיסק אחר |
| `-PythonExe` | | Python 3.12 כבר מותקן בשרת: `-PythonExe "C:\Python312\python.exe"` |
| `-PgBin` | | PostgreSQL 16 כבר מותקן: `-PgBin "C:\Program Files\PostgreSQL\16\bin"` (ההתקנה תבקש את סיסמת `postgres`) |
| `-CertFile`, `-KeyFile` | | HTTPS עם תעודה של הארגון (קבצי PEM). בדרך כלל יחד עם `-Port 443` |
| `-IgnoreManifest` | | להתקין גם אם קבצים השתנו בדרך. לא מומלץ: קודם בודקים מה השתנה |

## תפעול

| מה | איך |
|---|---|
| עצירה / הפעלה | `Stop-ScheduledTask MABAT` / `Start-ScheduledTask MABAT`, או דרך Task Scheduler |
| מצב | `Get-ScheduledTask MABAT`, והכתובת `http://<שרת>/api/health` מחזירה `{"status":"ok"}` |
| יומני שרת | `C:\MABAT\logs\mabat.log` (10 קבצים של 5 MB לכל היותר) |
| גיבויים | אוטומטי כל יום ב־02:30 לתיקיית הגיבויים, ועוד "גיבוי עכשיו" בהגדרות → גיבויים. **מעתיקים גיבויים מהשרת באופן קבוע** |
| שינוי הגדרה | עורכים את `C:\MABAT\.env` (כמנהל), ואז עוצרים ומפעילים את המשימה |

## הסרה

```powershell
powershell -ExecutionPolicy Bypass -File C:\MABAT\uninstall.ps1
```

הסקריפט עוצר את מבט ומסיר את המשימה ואת כלל חומת האש. הנתונים נשארים במקומם: מסד הנתונים, `C:\MABAT\data`, הגיבויים ו־`.env`. כדי למחוק גם אותם (אחרי גיבוי!): מסירים את PostgreSQL 16 מ־"Apps & features" ומוחקים את `C:\MABAT`.

## בניית החבילה (ברשת הפתוחה)

החבילה נבנית מהמאגר, על Linux עם אינטרנט (למשל ב־Codespace):

```bash
python deploy/windows/build_bundle.py
```

התוצאה נוצרת ב־`deploy/windows/build/MABAT`. הבנייה נכשלת אם החבילה עוברת 1,000 קבצים או 10 GB, מגבלות ההלבנה. אם בשרת כבר יש Python 3.12 ו־PostgreSQL 16, אפשר לבנות בלי המתקינים עם `--no-installers`.

לפני בנייה שמשנה ספריות, בודקים שהקיצוץ לא הוריד משהו נחוץ: `verify_trim.py` מריץ את כל הבדיקות מול אותן ספריות אחרי קיצוץ (ראו התיעוד בראש הקובץ).
