# מבט (MABAT)

מערכת בקרה, ניהול וארגון לחמ"ל תקשוב צפון. האפיון המלא נמצא ב־[`CLAUDE.md`](CLAUDE.md).

> ⚠️ **נתוני דמה בלבד.** אסור להכניס לריפו הזה נתונים אמיתיים (שמות אתרים, נ.צ, אנשים, השבתות).

## כניסה למערכת (נתוני דמה)

בהרצה הראשונה המערכת יוצרת נתוני דמה באופן אוטומטי.

| משתמש | סיסמה | הערה |
|---|---|---|
| `admin` | `mabat123` | מנהל מערכת (רואה את תפריט ההגדרות) |
| `noa`, `itay`, `maya`, `yonatan`, `shira`, `omer`, `tamar`, `uri`, `lior`, `roni`, `hila`, `daniel` | `mabat123` | סמב"צים |

## הרצה ב־GitHub Codespaces, בלי להתקין כלום (מומלץ)

1. נכנסים לדף ה־repo ב־GitHub.
2. לוחצים על הכפתור הירוק **Code**, עוברים ללשונית **Codespaces** ולוחצים **Create codespace on main**.
3. מחכים 3–5 דקות בפעם הראשונה. נפתח עורך בדפדפן, והמערכת נבנית ועולה ברקע. ההתקדמות מוצגת בחלון ה־Terminal.
4. כשהמערכת מוכנה, היא נפתחת בלשונית חדשה. אם הדפדפן חסם את החלון הקופץ: לשונית **Ports**, שורת `8080 (MABAT)`, לוחצים על אייקון הגלובוס 🌐.

**עדכון לגרסה החדשה** (מתוך ה־Terminal של ה־Codespace):

```bash
./update.sh
```

הנתונים נשמרים בין עדכונים. ה־Codespace נכבה לבד אחרי 30 דקות בלי שימוש, וכשחוזרים אליו (github.com/codespaces) המערכת עולה מחדש באופן אוטומטי. לחשבון אישי יש 60 שעות שימוש חינם בחודש. כדאי למחוק Codespaces ישנים שלא בשימוש.

## הרצה מקומית (Docker)

צריך [Docker Desktop](https://www.docker.com/products/docker-desktop/) מותקן ופועל.

```bash
git clone <repo-url> mabat
cd mabat
docker compose up -d --build
```

אחרי דקה בערך פותחים בדפדפן: **http://localhost:8080**


### עדכון לגרסה החדשה

```bash
git pull
docker compose up -d --build
```

### איפוס נתוני הדמה

```bash
docker compose exec api python -m app.seed --reset
```

### מערכת ריקה (רק המשתמש admin)

מוחק את כל הנתונים ומשאיר רק את המשתמש admin (סיסמה mabat123), את שלוש תצורות המשמרות ואת תבנית הפקודה הכללית:

```bash
docker compose exec api python -m app.seed --reset --admin-only
```

### מחיקה מלאה (כולל בסיס הנתונים)

```bash
docker compose down -v
```

## פיתוח בלי Docker

צריך Python 3.12 ומעלה, Node 22 ו־PostgreSQL 16 שרץ מקומית, עם משתמש ובסיס נתונים בשם `mabat` (סיסמה `mabat`).

```bash
cd backend
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt pytest
alembic upgrade head
python -m app.seed
uvicorn app.main:app --reload
```

```bash
cd frontend
npm install
npm run dev
```

ממשק המשתמש עולה ב־http://localhost:5173 ומעביר את `/api` ל־backend בפורט 8000. תיעוד ה־API זמין ב־`/api/docs`.

בדיקות: מתוך `backend/` מריצים `pytest` (הבדיקות לא משנות את בסיס הנתונים).

## מבנה

```
db/schema.sql        DDL מלא (טבלאות, views, טריגרים): מקור האמת לסכמה
backend/             FastAPI + SQLAlchemy + Alembic
  app/api/           endpoints
  app/seed.py        יצירת נתוני דמה
  tests/
frontend/            React + Vite + Mantine (RTL)
  src/he.ts          כל המחרוזות בעברית
  public/assets/logos/  לוגואים זמניים, להחליף בקבצים האמיתיים
deploy/windows/       חבילת ההתקנה לשרת Windows ברשת הסגורה (INSTALL.md)
docker-compose.yml
```

## העברה לרשת סגורה (שרת Windows)

ברשת הצה"לית המערכת רצה על שרת Windows, בלי Docker. החבילה נבנית ברשת הפתוחה:

```bash
./deploy/windows/build.sh
```

התוצאה נמצאת ב־`deploy/windows/build/MABAT`, וגם כקובץ אחד, `MABAT.zip`, להורדה. החבילה כוללת את מתקיני Python ו־PostgreSQL, את הספריות, את המערכת ואת סקריפט ההתקנה, ועומדת במגבלות ההלבנה: כ־190 קבצים ו־530 MB, כשהמגבלות הן 1,000 קבצים ו־10 GB. הוראות ההתקנה בשרת נמצאות ב־[`deploy/windows/INSTALL.md`](deploy/windows/INSTALL.md).

כל הנכסים (פונטים, אייקונים, ספריות) נארזים בתוך החבילה, ואין קריאות ל־CDN או לאינטרנט.

## גיבויים

הגדרות → גיבויים (מנהל בלבד). המערכת שומרת גיבוי אוטומטי כל יום ב־02:30 ומשאירה את 14 האחרונים, ואפשר גם לגבות ידנית, להוריד, להעלות ולשחזר. כל גיבוי הוא קובץ zip אחד שכולל את כל הנתונים ואת התמונות והלוגואים. הגיבויים נשמרים ב־`/data/backups` בתוך ה־volume `appdata`. כדאי להוריד גיבוי מדי פעם ולשמור אותו מחוץ לשרת, או להגדיר `BACKUP_DIR` לדיסק נפרד.
