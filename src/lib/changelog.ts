// The app's user-facing changelog. This is the single source of truth for the
// "What's new" dialog that greets users after an update ships.
//
// HOW TO RELEASE A CHANGELOG ENTRY
// --------------------------------
// When you ship something users should know about, add a new object to the TOP
// of CHANGELOG (newest first) with a fresh `version`. That's it — on their next
// visit, every user who hasn't acknowledged that version sees it in the dialog,
// and the header "What's new" button gets a dot until they open it.
//
// `version` must be unique and ordered newest-first by array position (the
// dialog compares by position, not by parsing the string, so any consistent,
// human-readable scheme works — we use YYYY.MM.DD, suffixing -2, -3 for a second
// release on the same day). Keep entries short and written for a non-technical
// reader: what changed and why it helps them.

export type ChangelogTag = "new" | "improved" | "fixed";

export interface ChangelogItem {
  tag: ChangelogTag;
  text: string;
}

export interface ChangelogEntry {
  /** Unique, ordered newest-first by array position. e.g. "2026.07.15". */
  version: string;
  /** ISO date (YYYY-MM-DD) shown in the dialog. */
  date: string;
  /** Short headline for this release. */
  title: string;
  items: ChangelogItem[];
}

// Newest entry first. Add new releases at the top.
export const CHANGELOG: ChangelogEntry[] = [
  {
    version: "2026.11.30-2",
    date: "2026-11-30",
    title: "Find and merge duplicate sites",
    items: [
      {
        tag: "new",
        text: "The Sites page now flags sites that are likely duplicates, such as the same site entered under slightly different names. Click the warning to see each set of possible matches side by side.",
      },
      {
        tag: "new",
        text: "For each set, merge the sites into one record or mark them as not duplicates. The most complete record is picked to keep by default, and you can choose a different one. Merging moves every project submission and site visit to the kept record and fills in its blank fields from the others.",
      },
      {
        tag: "new",
        text: "Dismissing the duplicates warning hides it until a new likely duplicate is found.",
      },
      {
        tag: "fixed",
        text: "Merging sites now also moves site visits and a won project's chosen site, so a won project no longer drops out of reports after its site is merged.",
      },
    ],
  },
  {
    version: "2026.11.30",
    date: "2026-11-30",
    title: "County reports show one combined total",
    items: [
      {
        tag: "improved",
        text: "When you pick a county (and no community) on the City Activity or Quarterly Summary report, you now get one combined county total. Each project is listed once, even if we submitted sites for it in several cities in that county. This carries through to the PDF and Excel exports.",
      },
      {
        tag: "new",
        text: "County reports now show a reminder that only sites with the County field filled in are counted. If a site seems to be missing, check its County field on the Sites page.",
      },
      {
        tag: "new",
        text: "Travis County is now available in the report County filter.",
      },
    ],
  },
  {
    version: "2026.11.10",
    date: "2026-11-10",
    title: "RFI parsing works again",
    items: [
      {
        tag: "fixed",
        text: "Pasting an RFI on the New RFI intake page was failing with \"Failed to parse RFI\" for every email. Claude now reads RFIs and fills in the review form again.",
      },
      {
        tag: "improved",
        text: "If parsing ever fails, the error box now says why, instead of pointing to server logs. You can still use \"Enter manually\" to keep working.",
      },
    ],
  },
  {
    version: "2026.10.07-2",
    date: "2026-10-07",
    title: "RFI intake always uses the newest Claude Sonnet",
    items: [
      {
        tag: "improved",
        text:
          "Automated RFI parsing now runs on Claude Sonnet 5.5 (previously Sonnet 4.6), and from here on it picks up each new Claude Sonnet release on its own — no update needed on our end. You use intake exactly as before; if the extracted fields ever look different from past RFIs, let us know so we can tune it.",
      },
    ],
  },
  {
    version: "2026.10.07",
    date: "2026-10-07",
    title: "The pipeline remembers how you like it",
    items: [
      {
        tag: "improved",
        text: "The pipeline page now remembers your Board or Table choice and your Received and Show filters, so it opens just as you left it next time. Your search text is not saved.",
      },
    ],
  },
  {
    version: "2026.08.18",
    date: "2026-08-18",
    title: "Plan future Placer AI requests, and assign tasks to teammates",
    items: [
      {
        tag: "new",
        text:
          "A new Placer calendar (in the sidebar, next to Placer requests) lets you plan Placer AI requests a city has told you are coming — a parade, a festival, whatever — before they're ready to work. Add a plan on its date, and it drops into the live queue automatically a set number of days later (7 by default, since Placer data usually isn't available sooner). Drag a plan to a different day to reschedule it, or click it to edit, release it into the queue early, or remove it.",
      },
      {
        tag: "new",
        text:
          "Plans can repeat — weekly, monthly, quarterly, or annually, either on a fixed day of the month or a specific weekday like \"the third Friday.\" Each occurrence is generated onto the calendar automatically; pause or retire a recurring plan anytime from the \"Recurring plans\" panel.",
      },
      {
        tag: "new",
        text:
          "You can now assign a task to a teammate, with an optional due date — from the new bell icon, from any Placer request, or from a plan on the calendar. They're notified right away, and again as the due date approaches and if it passes. Your tasks live on the new \"My tasks\" page.",
      },
      {
        tag: "new",
        text:
          "A notification bell in the top bar shows tasks assigned to you, Placer requests assigned to you, and due-date reminders, so nothing needed from you gets missed.",
      },
    ],
  },
  {
    version: "2026.08.18-2",
    date: "2026-08-18",
    title: "Archive completed Placer AI requests to the CRM",
    items: [
      {
        tag: "new",
        text:
          "A completed Placer AI request now has an \"Archive to CRM\" button — on its card in the queue, and on the request page. It opens a new email in Outlook addressed to the city contact, BCC's the CRM's archive address so it's logged automatically, and CC's your coverage partner. Fill in the contact once and it's remembered for next time — no more retyping the same handful of requestors' emails. When a partner submitted the request themselves, their contact info fills in automatically.",
      },
      {
        tag: "improved",
        text:
          "An admin can now set each staff member's \"Auto-CC partner\" from the Users page — whoever should be CC'd when that person archives a request to the CRM.",
      },
    ],
  },
  {
    version: "2026.08.11-2",
    date: "2026-08-11",
    title: "Demand-for-space charts on the dashboard",
    items: [
      {
        tag: "new",
        text:
          "The dashboard has two new charts showing what kind of space our prospects are after. \"Existing-space demand\" groups projects that want an existing building by square footage; \"Greenfield demand\" groups projects that want land by acreage. A project lands in one chart or the other based on its existing-building preference, and both respond to the filters at the top of the page. Projects with no existing-building preference recorded are noted below the charts.",
      },
    ],
  },
  {
    version: "2026.08.11",
    date: "2026-08-11",
    title: "A refreshed look across the app",
    items: [
      {
        tag: "improved",
        text:
          "The whole app has a cleaner, more modern look: a light neutral background with white cards, and HCEDP green used as a highlight for buttons, links, and the active menu item. Every screen (pipeline, sites, leads, dashboard, reports, intake, project pages, and Placer requests) now shares the same style, so things feel consistent wherever you are.",
      },
      {
        tag: "new",
        text:
          "Navigation moved to a sidebar on the left, so every area is one click away and there's more room for the board and tables. It shrinks to just icons on smaller screens.",
      },
      {
        tag: "new",
        text:
          "The Pipeline now has a Table view alongside the board. Use the Board / Table toggle at the top left: the board is best for moving projects between stages, the table is best for sorting and scanning many projects at once. Your filters and search apply to both, and your choice is remembered.",
      },
    ],
  },
  {
    version: "2026.08.10",
    date: "2026-08-10",
    title: "Add Placer requests yourself",
    items: [
      {
        tag: "new",
        text:
          "You can now add a Placer AI request straight from the Placer Requests board with the \"Add request\" button. Use it to log requests that came in by phone or email, or to seed ones a city sent before it had a login. Pick the city, and set a starting status if it's already underway or finished.",
      },
    ],
  },
  {
    version: "2026.07.15",
    date: "2026-07-15",
    title: "What's new, and a tidier pipeline",
    items: [
      {
        tag: "new",
        text:
          "This dialog. Whenever we ship an update, you'll see a short list of what changed the next time you open the app. You can reopen it anytime from the \"What's new\" button in the top bar.",
      },
      {
        tag: "fixed",
        text:
          "The \"sites submitted\" count on a pipeline card no longer spills past the edge of the card when a project also has a long date label.",
      },
    ],
  },
];

/** The version users are brought up to date with when they dismiss the dialog. */
export const CURRENT_VERSION = CHANGELOG[0]?.version ?? "";

// Entries newer than the one the user last acknowledged, newest first. A null
// (never dismissed) or unrecognized `seen` value yields the whole changelog.
export function entriesNewerThan(seen: string | null | undefined): ChangelogEntry[] {
  if (!seen) return CHANGELOG;
  const idx = CHANGELOG.findIndex((e) => e.version === seen);
  if (idx === -1) return CHANGELOG;
  return CHANGELOG.slice(0, idx);
}
