// All Hebrew UI strings live here (spec §0.5).
export const he = {
  app: {
    name: "מבט",
    tagline: "בקרה · ניהול · ארגון | חמ\"ל תקשוב צפון",
  },
  nav: {
    dashboard: "לוח בקרה",
    works: "עבודות",
    incidents: "תקלות",
    orders: "פקודות",
    shifts: "משמרות",
    handover: "חפיפה",
    descriptors: "מתארים",
    audit: "יומן עדכונים",
  },
  logos: {
    tikshuvPzn: "תקשוב פצ\"ן",
    matkapNorth: "מתקא\"פ צפון",
    pzn: "פצ\"ן",
  },
  topbar: {
    currentShift: "משמרת נוכחית",
    noShift: "אין משמרת פעילה",
    noOperators: "לא שובצו סמב\"צים",
    settings: "הגדרות",
    switchUser: "החלף משתמש",
    logout: "התנתק",
    admin: "מנהל",
  },
  settings: {
    descriptors: "ניהול מתארים",
    approvalRules: "חוקי אישור",
    shiftTypes: "סוגי משמרות",
    orderTemplates: "תבניות פקודה",
    users: "משתמשים",
  },
  login: {
    title: "כניסה למערכת",
    switchTitle: "החלפת משתמש",
    username: "שם משתמש",
    password: "סיסמה",
    submit: "כניסה",
    invalid: "שם משתמש או סיסמה שגויים",
    error: "שגיאה בהתחברות, נסה שוב",
  },
  common: {
    comingSoon: "המסך ייבנה בשלב הבא",
    loading: "טוען...",
    notFound: "הדף לא נמצא",
    backHome: "חזרה ללוח הבקרה",
    serverError: "שגיאת שרת",
  },
} as const;
