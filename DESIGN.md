# Serverspace

## Direction

A home operator checks a phone in low light, scans several devices and follows a warning to its source. Preserve the dark violet identity. Keep navigation, device health and destructive actions visually distinct.

## Structure

- Open the [overview](src/components/fleet/overview.tsx) with one row per physical device. Show CPU, RAM, primary disk, uptime and status.
- Place trends, checks and active containers below the device list. A row opens device details with storage, temperatures and workload links.
- Use the [navigation](src/components/fleet/navigation.tsx) rail on desktop and a bottom bar on phones. Keep search, the phone link and logout in reach.
- Link directly to container details by host and full container ID. Put the affected device in each confirmation.
- Keep service inventories read-only. Link active alerts to filtered services, Docker or device details.
- Keep journal output, boot behavior and configuration editing on the [game detail](src/components/dashboard/server-detail.tsx) page.

## Visual system

Use the [OKLCH variables](src/app/globals.css) for surface, border, text, focus and status colors. Set interface text in locally bundled Geist. Use tabular numbers for metrics and monospace for logs and configuration. Let table rows reflow into labeled fields at phone widths.

Pair status text with a dot or icon. Use green for running, muted text for stopped or missing, rose for failures and amber for transitions. Use verbs for actions and switches for persistent settings or automatic updates.

## Interaction

The [resource chart](src/components/fleet/chart.tsx) accepts touch, pointer movement and arrow keys. Include time and value in its accessible description. Leave gaps when collection fails. Keep at least one device selected.

Disable stale commands. Confirm every Docker action and game interruptions. A submitted restart alone cannot prove application readiness. Keep failure feedback visible and guard unsaved file edits.

Run [browser tests](tests/fleet.spec.ts) with touch and keyboard input. Check 320 px layouts, long names, visible focus, chart inspection and reduced motion. Verify that controls remain reachable above the phone’s safe area.
