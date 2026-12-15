# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Shift operators (סמב"צים) and staff of the Northern Command Comms/IT Operations Center (חמ"ל תקשוב, מתקא"פ צפון). They work 8 or 12 hour shifts around the clock, switch users at every shift change on a shared workstation, and need to know within seconds what is happening now: who is on shift, what is broken, which works are approved, and what the previous shift handed over.

## Product Purpose

מבט ("a glance") replaces Excel sheets and WhatsApp groups as the single place where the operations center manages works and their approvals, incidents, orders, the shift board, the shift handover and the audit log. Success: the center runs a full week on it without falling back to Excel/WhatsApp.

## Positioning

Built for this one operations center and its rituals: the shift is the unit of time (every change is stamped with user and shift), the handover locks the system until the incoming shift signs, and approvals are derived from rules rather than typed by hand.

## Operating Context

- Used day and night. Lighting changes by shift: a lit room by day, dimmed at night. Both a light and a dark appearance are needed (confirmed).
- Screens: desk workstations used up close, and a large wall screen in the room read from a distance, for the dashboard and the shift board (confirmed). Not designed for phones or small laptops in the MVP.
- Shared workstations; "switch user" happens at every shift change.
- Closed IDF network in production: no internet, every asset bundled locally.

## Capabilities and Constraints

- Hebrew only, right-to-left. Dates DD/MM/YYYY, 24h times, Asia/Jerusalem.
- Offline: fonts, icons, logos and libraries are bundled; no CDN, no external APIs.
- Development uses fake seed data only; real data (sites, coordinates, people, outages) is classified.
- Stack in place: React 18 + Vite + TypeScript, Mantine 7 (RTL), TanStack Query; FastAPI + PostgreSQL behind it.
- Modules: dashboard, works and approvals, incidents, orders, shifts (weekly board, constraints, per-day scheme), handover, descriptors (people, units, sites, equipment, approvers, outage types), audit log, settings.
- Shift operators have a personal color that marks their shifts on the board.

## Brand Commitments

- Name: מבט, tagline "בקרה · ניהול · ארגון | חמ"ל תקשוב צפון".
- Logos of תקשוב פצ"ן, מתקא"פ צפון and פצ"ן appear in the top bar (placeholders today in `frontend/public/assets/logos/`, to be swapped for the real files). No mandated colors or typefaces (confirmed: "logos only").

## Evidence on Hand

Only synthetic seed data (fake names, sites, shifts). No real content may be added to the repository.

## Product Principles

1. Seconds to orientation: the current shift, open problems and pending approvals are readable at a glance, also from across the room.
2. Calm over a long shift: nothing that tires the eyes or competes for attention without reason; state color only where it carries meaning.
3. Every change is accountable: who, when, in which shift.
4. The tool of this center, not generic office or military software.

## Accessibility & Inclusion

Readable at distance on the wall screen; comfortable for 8–12 hour use in both bright and dim rooms; keyboard focus visible; color never the only carrier of meaning (operator colors are always paired with names).
