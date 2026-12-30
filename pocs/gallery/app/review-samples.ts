// Sample inputs for gallery review pages (#2462): piece name → the props it is shown with.
//
// Most pieces need nothing here: page blocks fill themselves from their registered default
// content, and a piece missing a required input says which one instead of rendering blank.
// Add a line when a piece needs something to look like itself — one line per piece, plain data.
// A `?props={...}` query on the review link still wins over what's here.
export const reviewSamples: Record<string, Record<string, unknown>> = {
  TeamColorSwatchPicker: { colors: ['red', 'blue', 'green', 'amber', 'violet'], modelValue: 'blue' },
  CollabPresence: { users: [{ user: { id: 'u0', name: 'Ada Lovelace' } }, { user: { id: 'u1', name: 'Grace Hopper' } }, { user: { id: 'u2', name: 'Alan Turing' } }, { user: { id: 'u3', name: 'Linus Torvalds' } }, { user: { id: 'u4', name: 'Margaret Hamilton' } }, { user: { id: 'u5', name: 'Tim Berners-Lee' } }], maxVisible: 3 },
  // 3 users; `?props={"users":[...1 or 6...]}` on the link shows the other counts
  CollabEditingBadge: { roomId: 'review', variant: 'avatars', users: [{ user: { id: 'u0', name: 'Ada Lovelace' } }, { user: { id: 'u1', name: 'Grace Hopper' } }, { user: { id: 'u2', name: 'Alan Turing' } }] },
  // Sales sync (#806): Details/DeviceList take plain data; Status polls the server, so it needs the signed-in app.
  SalesSyncDetails: { devices: [{ deviceId: 'device:a1b2c3d4e5', lastContactAt: 1_700_000_000_000, lastPullAt: 1_699_999_900_000 }], lostEdits: [], now: 1_700_000_060_000, showEmpty: true },
  SalesSyncDeviceList: { devices: [{ deviceId: 'device:a1b2c3d4e5', type: 'till', claimedAt: 1_699_000_000_000 }, { deviceId: 'f6e5d4c3b2', type: 'print-device', claimedAt: 1_699_000_000_000 }], syncDevices: [{ deviceId: 'device:a1b2c3d4e5', lastContactAt: 1_700_000_000_000, lastPullAt: 1_699_999_900_000 }], now: 1_700_000_060_000 },
  SalesSyncStatus: { teamParam: 'review' },
  // Kitchen display ticket (#4480): one (order × location) card; `armed: true` shows the confirm overlay.
  SalesBlocksKitchenDisplayTile: { job: { id: 'o1:loc1', orderNumber: '42', clientName: 'Ada', isPersonnel: false, items: [{ title: 'Fries', quantity: 2, remarks: 'no salt' }, { title: 'Burger', quantity: 1 }] }, age: '1m 20s', armed: false, confirmed: false },
  // Tabbed admin section shell (#4636): a title and four tabs, so the bar looks like itself.
  // Page bar (#4749): four actions, so a narrow window shows 2 icons + the ⋯ menu.
  CroutonPageHeader: { title: 'Members', meta: '3 members', section: 'Team', actions: [{ label: 'Invite', icon: 'i-lucide-user-plus', color: 'primary', onClick: () => {} }, { label: 'Import', icon: 'i-lucide-upload', onClick: () => {} }, { label: 'Export', icon: 'i-lucide-download', onClick: () => {} }, { label: 'Settings', icon: 'i-lucide-settings', onClick: () => {} }] },
  // Layout editor in the four sizes (#4853): two panes, the form folded at Narrow, opened at 800px (the Wide mark).
  CroutonLayoutBreakpointAuthor: { initialWidth: 850, modelValue: { renderer: 'panes', root: { type: 'split', direction: 'horizontal', children: [{ type: 'leaf', blockId: 'collection-list', id: 'list', defaultSize: 40 }, { type: 'leaf', blockId: 'entity-form', id: 'form', defaultSize: 60 }] }, breakpoints: [{ minWidth: 561, root: { type: 'split', direction: 'horizontal', children: [{ type: 'leaf', blockId: 'collection-list', id: 'list', defaultSize: 50 }, { type: 'leaf', blockId: 'entity-form', id: 'form', defaultSize: 50 }] } }, { minWidth: 851, root: { type: 'split', direction: 'horizontal', children: [{ type: 'leaf', blockId: 'collection-list', id: 'list', defaultSize: 60 }, { type: 'leaf', blockId: 'entity-form', id: 'form', defaultSize: 40 }] } }], exactBreakpoints: true } },
  // Published layout at exact widths (#5576): 60/40 from 851 px, 50/50 from 561 px, `stats` a button from 321 px (#5687), folded below 321 px — the fold is drawn as a button too (#6004), so below 321 px `stats` is a button too, not a side tab.
  CroutonLayoutResponsiveRenderer: { interactive: false, tree: { renderer: 'panes', exactBreakpoints: true, root: { type: 'split', direction: 'horizontal', children: [{ type: 'leaf', id: 'list', blockId: 'collection-list', defaultSize: 40 }, { type: 'leaf', id: 'stats', blockId: 'stats', defaultSize: 60 }] }, breakpoints: [{ minWidth: 0, collapsed: ['stats'] }, { minWidth: 321, collapsed: [], buttons: ['stats'] }, { minWidth: 561, collapsed: [], buttons: [], root: { type: 'split', direction: 'horizontal', children: [{ type: 'leaf', id: 'list', blockId: 'collection-list', defaultSize: 50 }, { type: 'leaf', id: 'stats', blockId: 'stats', defaultSize: 50 }] } }, { minWidth: 851, root: { type: 'split', direction: 'horizontal', children: [{ type: 'leaf', id: 'list', blockId: 'collection-list', defaultSize: 60 }, { type: 'leaf', id: 'stats', blockId: 'stats', defaultSize: 40 }] } }] } },
  // Leave dialog (#5244): `open` falls through to its UModal/UDrawer, so the review shows it open.
  CroutonLeaveConfirm: { label: 'Uiterlijk', open: true },
  // Page history line (#5798): text and a setting on one row, plus a title change with its old → new under it.
  CroutonActivityLineChanges: { changes: [{ label: 'Contenu', locale: 'fr' }, { label: 'Titre', locale: 'fr', detail: '« Accueil » → « Bienvenue »' }, { label: 'Afficher dans la navigation' }] },
  CroutonTabsPanel: { title: 'Team', tabs: [{ label: 'Members', icon: 'i-lucide-users', to: '/' }, { label: 'Domains', icon: 'i-lucide-globe' }, { label: 'Redirects', icon: 'i-lucide-arrow-left-right' }, { label: 'Translations', icon: 'i-lucide-languages' }] },
}
