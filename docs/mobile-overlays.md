# Mobile overlay behavior

Native `Input type="time"` keeps its picker and HTML value semantics, but the
product layer in `src/index.css` sets `appearance: none` and border-box sizing.
iOS RenderTheme otherwise changes percentage-width date/time controls to
content-box and enforces an intrinsic minimum, allowing their borders beyond
the page rail. Do not fix this by clipping the page. `test:time-inputs` checks
the shared controls in WebKit and Chromium; macOS WebKit does not reproduce the
iOS native theme, so a pass does not establish actual-device correctness.

Inline image viewing composes the existing FullscreenDialog. Its ControlBar
header remains outside one min-height:0 scrolling image body; both respect the
shared visible viewport and safe areas. Base UI retains modality/focus trapping.
Fit/natural-size zoom must not enlarge the document root or hide Close. Native
source focus returns only after explicit dismissal and a valid editor owner.

`src/overlays.css` is the product layout layer for portalled drawers and dialogs.
`useVisualViewport()` runs once in `App` and publishes the visible height, top
and bottom offset to the document. It handles overlay keyboards, resized layout
viewports, browser chrome and iOS viewport panning. Pinch zoom does not resize the
application layout.

Inline document popovers use `useVisualViewportBoundary(open)` from the same
viewport module. It subscribes only while open to the app's geometry event and
passes a current Rect to Base UI's `collisionBoundary`. `PopoverContent` forwards
the official `collisionBoundary` and `sticky` positioning props to its Positioner.
Inline type/color/block menus enable sticky shifting, so panning an anchor above
the keyboard viewport cannot limit the menu to that offscreen anchor. This is
popup positioning; page action buttons keep their existing ControlBar geometry.

- For actual modal drawers/dialogs, Base UI owns focus trapping, return focus,
  page scroll locking, touch gestures and field reveal via
  `Drawer.VirtualKeyboardProvider`. Native mobile form pages have no modal trap
  or scroll lock; their separate contract is described below.
- Viewport CSS must update synchronously before Base UI's queued focus alignment.
  Otherwise it can retain padding calculated from the pre-keyboard rectangle.
- Non-snap drawers use intrinsic height, capped by the available viewport.
  A measured fixed height would retain the keyboard's smaller height after close.
  Messages, assistant and notifications use a right drawer from 768px.
  On phones, MobileFormScreen with sectionTitle mounts a named main in normal
  flow. The source is hidden and restored through the shared history entry.
  The page owns its header and Back action. The list or history scrolls between
  the header and actions within the visual viewport, including keyboard panning.
- Use one `app-drawer-body` with `min-h-0 flex-1 overflow-y-auto`, or the shared
  `ScrollArea`, between the header and footer. Preserve `min-h-0` throughout the
  flex chain. Fields must not shrink to fit instead of scrolling.
- Header, close action and footer remain outside the body scroller. Footer padding
  respects the safe area; while the keyboard is open, its own 16px padding
  replaces the home-indicator inset below the keyboard. Under 420px of visible
  height, header descriptions become visually hidden and remain accessible.
- The wish editor body disables native scroll anchoring, and its empty image
  placeholder can shrink on phones so focused fields remain reachable. Defer
  drawer field-reveal correction until the sheet's initial reveal and native
  focus scroll have settled. The shared keyboard correction waits 500 ms for
  drawers and keeps the focused field within the scroller.
- `canAutofocusForm()` permits initial field autofocus only on wide screens with
  a fine pointer and hover. Opening a mobile form, including in landscape, does
  not summon the keyboard. Explicit inline rename actions may focus their input.
- The full-screen editor uses the same viewport coordinates and scrolls its own
  body to reveal focused fields. The create-wish drawer must not inherit the
  full-screen editor's outer padding or minimum viewport height.
- If a sibling modal is opened from the wish editor, suspend the parent trap and
  dismissal until it closes, preserving the editor's form and return-focus target.
- The coins icon in a product Wishlist group header opens the fundraising
  Drawer, bottom on mobile and right on desktop. The panel has one scrolling
  body, a persistent close control, a shared bottom footer for actions and its
  own nested contribution confirmation.
  Closing it restores focus to the icon and preserves the group's scroll position.
  See [the fundraising contract](wish-group-fundraising.md).
- Digital contact cards from public profiles and profile settings use
  `MobileFormPages` below 768px. The document scrolls and the fixed footer
  holds Back, Share and More. Both Back controls restore the source page.
  Wider screens retain the right drawer. `npm run test:contact-cards`
  checks QR rendering, canonical address, vCard and JSON exports, and dismissal.

- Store orders open over the mounted store in a right drawer from 768px and a
  bottom drawer below 768px. The order list scrolls independently of the header.
  The `/app/orders` URL opens the same drawer directly. Dismissal restores the
  store history entry when opened from the store and replaces a direct entry
  with `/app/store`. The nested return confirmation dismisses independently.
- Use `DrawerSectionHeader` for web drawer headers and form page headers.
  The shared `DrawerTitle` uses Geist 24px/32px at weight 600 and wraps long
  titles within the available width. Embedded detail titles use the same role.
  A dedicated header uses a 16px inset, an 8px gap and a transparent surface
  above the scrolling body. On desktop, Back is before the title and the
  circular 48px Close control is after it. On native mobile form pages, Back
  remains in the shared bottom row. The drawer header divider is enabled by
  default. Nested profile settings use the borderless variant. Programmatic
  title focus has no outline and control focus remains visible.
- In «Приложение iPhone», the code field and its help text sit directly in
  the scrollable form body. «Подтвердить iPhone» uses the form-owned
  `DrawerFooter` on desktop and shares the fixed mobile row with Back.
  The code submits with Enter or the footer button. The iOS screen
  pins its confirmation action using the bottom safe area.
- Wishlist tile settings open a bottom drawer below 768px and a right-side
  drawer at wider viewports. Dismissal returns focus to the tile's settings
  button. New-list creation uses the standard form surface.

## Verification

Product `DrawerFooter` composes the installed primitive with `ControlBar` and
`app-form-actions`. Custom contact and wish footers use the same composition
through `MobileFormFooter` on desktop. All use 48px pill buttons, 48px circular
icon actions, 20px glyphs, 18px/28px text and an 8px gap. Every footer keeps
text and icon actions in one row. The primary action uses the filled
`default` variant and fills the remaining width. Use short visible labels with
full accessible names when the drawer is narrow. Desktop
footers use the same 16px inset and separator, outside the body scroller. Footer
containers are transparent at every viewport: no background, gradient, backdrop
blur or painted pseudo-element. Only individual controls have opaque surfaces.
When an editor without an overflow menu offers deletion, place the icon-only destructive button directly
after the primary action in the footer and keep the full accessible label and
existing confirmation. Native forms include Back in the same fixed row. The
desktop catalog and Wishlist drawers use this footer for their main actions,
while their standalone routes retain the shared ContentPage action layout.
Disabled actions remain opaque; destructive colors survive hover and
disabled states. Icon-only close actions also compose `ControlBar`. None of
these rules change the upstream Drawer/Button primitives.

Run `npm run test:drawers`, `npm test`,
`npm run test:ui`, and `npm run build`.

`npm run test:text-edit` covers inline popovers; the style matrix also simulates
a 220px VisualViewport panned down by 96px and requires the color menu to remain
inside it with 16px gutters. Real iOS keyboard review is still separate evidence.

The drawer smoke test starts a temporary Vite server on loopback port 5187 and a
headless Chrome process (`CHROME_PATH` can override the executable). It tests the
actual new-form components and the common scroll/full-screen compositions, with
production styles. API requests are rejected by the test: it supplies only fresh
unsaved component props and neither substitutes a database nor creates accounts,
sessions or domain records. Any live API verification must use the configured
production database.

Coverage includes 320/390/414px portrait, 768/820px transitions, 896px landscape,
1024/1440/1920px desktop and a 390×400 short window;
keyboard resize and panning; first/last field focus; footer reachability; height
restoration; touch body scrolling; swipe dismissal; nested drawer Escape; and
release of the document scroll lock. Real form variants run at every size and
assert all four corner radii, exact control and glyph sizes, text metrics,
opacity, background alpha, label fit and 8px action gaps.
To isolate failures, use `DRAWER_WIDTHS`, `DRAWER_MODES`, or `DRAWER_CASES`.

The keyboard geometry is simulated using VisualViewport events. This is not a
substitute for a final on-device iOS Safari/Telegram WebView keyboard check.

On phones, the global sphere and section switchers share a bottom row with the
planning launcher. Their popups prefer the top side and respect the available
visual height. The row uses the shared safe-area/VisualViewport position; with
the keyboard open, it keeps a 16px inset above the keyboard instead of adding
the home-indicator inset below it. Native form pages hide the source navigation
with the rest of the source screen. `node scripts/mobile-navigation-smoke.mjs`
checks placement, menus, safe area, keyboard geometry, source hiding and desktop
header preservation using presentation props only; all API calls are rejected.

Planning uses a fixed viewport shell with `top: --app-visual-top` and
`height: --app-visual-height`. The To Do surface owns its vertical scroll with
scroll anchoring disabled. On mobile its top date/Add row scrolls with the list;
Add opens a separate native task page, with no inline composer. Desktop retains
its date ribbon and composer composition. Floating controls use the shared
VisualViewport/safe-area navigation inset.

On phones below 768px, wish creation follows the native mobile form-page
contract described below. Desktop drawer sizing is unchanged.

Catalog item details now navigate on mobile to `/app/wishes/catalog/item/:itemId`.
This is an independent protected route with a read-only item endpoint, normal
page scrolling and browser history. No Drawer, backdrop or scroll lock
is mounted on that route. Reloading the URL reloads the same item; unavailable
and private items return an error instead of falling back to another record.
The catalog uses its right-hand Drawer on desktop.

Wish details use their existing public `/username/wishes/:wishId` route or the
shared `/s/:token/wishes/:wishId` route as an independent mobile page. The
profile, wishlist grid and group dialog are not rendered while that page is
open. The title and description are normal HTML rather than Drawer semantics;
the global header and planning launcher are absent on mobile detail routes.
Opening a wish from the private dashboard navigates to its public-profile route
(the existing authenticated profile endpoint still determines access).

## Mobile form pages

Text documents now use `InlineDocument` / `EditableTextBlock`: tapping the prose
places a caret in the document. They do not open a drawer or native form page,
lock scrolling, or add a fixed Save/Back row. The document remains the vertical
scroll owner. Autosave and draft recovery follow [inline-editing.md](inline-editing.md).
Read-only/loading/error states never enable writing. `test:text-edit` covers the
mobile and desktop matrices, including a short viewport.

All application form drawers use `form-surface.jsx`, which keeps the installed
shadcn Drawer on desktop and uses `MobileFormPages` below 768px. Mobile forms
have a `formScreen` URL/history entry and render into a normal document-flow
page host through the shared `ScreenPortal`. No Drawer, backdrop, fixed-height
sheet, focus trap or document scroll lock is created on mobile.

На доске объявлений профиля добавление и редактирование используют этот же
сценарий, что и добавление желания. На компьютере форма открывается справа:
закрытие в шапке, публикация или сохранение в общем футере. На телефоне
открывается отдельная страница, где «Назад» и основное действие находятся
в одной нижней строке. Ошибка публикации показывается внутри формы и сохраняет
введённый текст. Отмена возвращает фокус на кнопку, открывшую форму.

The source React tree is cached, hidden and inert while a form page is active;
its contexts and save callbacks remain intact. Short forms fill the visible viewport;
longer forms grow with the document. Their minimum height uses
`--app-visual-height`, not `100dvh`, because iOS can overlay the keyboard without
resizing the layout viewport. The document is the only scroll owner. Smooth
scrolling is disabled while a form page is active so keyboard focus and WebKit
panning do not trigger a competing animation.
Entry and source-scroll restoration use explicit `behavior: "instant"`. While
a form is open, its source history entry uses manual scroll restoration so a
browser traversal cannot start a second scroll when the source's smooth-scroll
CSS returns. The form host restores the saved position after React makes the
source visible and returns the entry to its previous restoration mode after the
traversal. `test:form-pages` checks both page and browser Back from a deep source
position frame by frame, including restoration of the previous history mode.
Queued opener focus restoration applies only while the document has no focused
control. If a source field or calendar control has already received focus after
closing, preserve that new owner. `test:calendar` focuses the newly created
event's resize control before the return frame and verifies its Arrow key action.

`MobileFormFooter` keeps Back, submit and optional delete in one fixed
`ControlBar`, with 48px controls and 8px gaps. Its bottom uses
`--layout-navigation-bottom`: visual viewport offset plus 16px or the larger
safe area; keyboard mode omits the home-indicator inset.

While the keyboard is open, the fixed row instead uses a top anchor calculated
from `--app-visual-top + --app-visual-height`, minus the gap and control height,
with `bottom: auto`. This avoids subtracting a keyboard inset from WebKit's
moving fixed bottom edge during document panning. Document `scroll` also updates
the viewport metrics, since WebKit can defer `VisualViewport.scroll` until the
gesture ends. The row retains its form owner and the document remains the only
scroll owner.
The row has no background slab, border or extra padding; individual controls are opaque.
Disabled controls use the product's solid muted surface/text at full opacity;
they must conceal scrolled fields just like enabled controls. A document tail of
one control height plus two 16px gaps and the safe area lets the final field
scroll above it. Never position Back independently when a form footer exists.
Forms without a footer (such as date selection) retain the shared fixed Back.

Submit stays inside its original HTML form: validation, Enter submission, busy
and close guards are preserved. A form footer registers with its page context so
nested screens show exactly one Back, alongside their own actions. Desktop
Drawer footers remain outside the body scroller. At narrow widths delete may
use an icon with its complete accessible name; the shared Back replaces Cancel.
Principle and thesis editors place a round 48px trash icon beside Save in the
same footer on mobile and desktop. Mobile uses «Сохранить» with the complete
accessible name «Сохранить изменения». The trash opens the existing confirmation
dialog; it has no separate body row or divider. Other `EditorDeleteAction` callers
retain their existing layout unless they opt into its `compact` composition.
`npm run test:form-actions` is required before release and checks scroll positions,
48px row alignment, hit targets, form ownership, Enter, busy Back, keyboard resize
and viewport panning at 320–1920px, including short viewports.

Detail pages use
`ContentPageActions` to move the original controls through `ScreenPortal` into
the same fixed row as Back: 48px Back, flexible main action, 48px overflow,
with 8px gaps. Catalog details without overflow use Back and the accent action.
Owner product details use the accent `default` variant for search and refresh
in both the drawer and the page. The main action and overflow stay on one row,
including while loading. Fulfillment and the destructive Delete item are in
the owner's menu. Cancelling deletion returns focus to the menu trigger. Other details keep
their primary action in the row with compact visible labels and complete
accessible names. The document tail
lets the final content scroll above the row; no top navigation row is reserved.
The action row preserves its position with visual-viewport/keyboard changes,
has no background slab, and retains opaque individual surfaces. Desktop actions
stay in their original content position. `npm run test:details` checks these
states at 320/390px, short viewports and desktop transition/wide breakpoints,
including overflow focus return, scroll reachability and Back.
The task editor keeps Save and Delete in one row, alongside Back on mobile. Save
takes the remaining width; Delete uses a circular trash icon with the full
task/series action in its accessible label, title and confirmation dialog.
The wish editor uses the same save-first order and circular delete action.
Both actions remain at least 48px high, including at 320px width.
Nested forms have their own history entries and
return to the parent's unchanged draft. A form is marked as entered when its
browser history entry is written, so a fast Back cannot skip reconciliation
before React observes the intermediate URL. Reconciliation also listens directly
to browser `popstate`: Router updates may coalesce a fast push/back cycle without
rendering its intermediate location. Disposal checks the committed browser URL
before navigating back, preventing an additional Back from a stale React location.
Existing fullscreen group dialogs are
suspended and their portals hidden while a native form page is open.

Form URLs represent transient editing sessions, not persisted drafts. Reloading
such a URL returns to its owning section and never replays an operation. File
uploads, validation, cancellation and explicit saves retain their existing
behavior. Confirmation dialogs keep their shared modal primitives.

`PlanningDatePicker` uses an independent `MobileFormScreen` below 768px, with
the heading and calendar on the page and the shared 48px Back at the bottom.
There is no dialog, backdrop, rounded sheet or document scroll lock. The calendar
fills its form rail; one document scroller reveals the last week and optional
clear action above Back even in a short viewport. Month and year selectors
remain the installed shadcn Select. Desktop keeps its anchored Popover.

Selecting or clearing closes the date page and then applies the local date key.
`MobileFormScreen.onAfterClose` waits for the owner's Router history to restore
before running this callback, so a URL-based date change cannot retain or revive
the dismissed `formScreen` entry. Back cancels. A picker opened from a task form
has its own history entry and returns to the same unsaved draft. The parent form's
Save is still the only operation that persists the task. `npm run test:dates`
covers this in StrictMode, including leap days, clearing, URL/list preservation,
both Back actions, short mobile viewports and desktop popovers; all API requests
are rejected. It is required by `check:release`.

`node scripts/mobile-form-pages-smoke.mjs` tests all component form fixtures at
320/390/640/767px, key desktop breakpoints, native scrolling, viewport shrink, Back,
nested drafts, busy guards, StrictMode and a suspended group. The fixture rejects
all API requests. The live wish/list flow is also checked without saving data.

### Contact cards and editor

In the contact list, the favorite toggle sits in the lower-left corner of the
card footer. Notes and social links can wrap alongside it. In read-only views,
the footer appears only if there are notes or links. `test:contacts` checks the
footer with and without secondary actions.

`ContactEditForm` owns a flex column: one `ScrollArea` for `.contact-detail__edit-body`
and a sibling `MobileFormFooter` composed through `ControlBar`. Desktop Favorite,
Save and Delete stay in a single 48px row outside the scroll viewport. On mobile,
Back is first and the remaining actions keep their order with the native
page/VisualViewport contract;
the document remains the only vertical scroll owner. Do not wrap the entire editor
in another `ScrollArea` or restore a sticky footer inside its fields.

The profile header places the avatar and name in separate grid columns. The
favorite toggle is immediately to the left of Save for existing contacts.
The avatar (including its empty placeholder) is a keyboard-accessible button that
opens the existing authenticated file upload. Separate upload/social-import buttons
are not rendered. Complete supported social URLs trigger a debounced photo lookup
without requiring blur when no photo is present; existing/manually selected photos
are preserved. Changed links, manual uploads and unmount invalidate pending results;
unused assets from late results are released. Public-photo failures remain visible.
Removal is labelled “Удалить фото” in the named photo group below the header.
`node scripts/contact-photo-smoke.mjs` checks automatic lookup, stale responses,
manual replacement and native mouse/keyboard file selection at eight viewports,
using explicit fixture transport and rejecting unrelated API requests.
The company field uses the shared Combobox for optional suggestions from the
authenticated contact feed’s full company facet. Both contact editors allow new
names. Suggestions ignore case, repeated spaces and the distinction between Е
and Ё. The import label «Не отсортированные» is omitted from suggestions.
`test:contacts` covers navigation and selection using companies beyond the
first page of contacts.

Each link row has a URL input and an independent destructive removal button.
Saving keeps existing labels for unchanged addresses and derives new labels from
the social platform or hostname. The body owns section spacing with
`--layout-page-gap`. The full editor fixture
includes its actual right-hand Drawer, close toolbar and photo state.
`test:form-actions` checks header collisions, distinct delete labels, desktop
scroll/footer separation, and mobile scroll/keyboard action geometry.

Inline prose menus establish computed fixed positioning before their first
Floating UI measurement. The Tiptap React initial inline absolute style must not
make a relative body add document scroll to viewport coordinates. The local
inline-menu CSS owns this initialization; the document/body layout is unchanged.
The first-offscreen-selection regression includes the first link panel, short
viewports and a live read-only check with an exact 8px selection-to-toolbar gap.


Table row/column menus share the fixed body-host/VisualViewport boundary used by
the inline editor. On short desktop the menu has one scrolling body; text actions
remain reachable at its tail. Hover controls use ControlBar48px/20px and disappear
while typing; they do not reserve a permanent toolbar row. A pointer capture is
cancelled on Escape, document/access change, blur, visibility loss or capture loss.
Closing the axis popup synchronously focuses the editor before the next shortcut.
The current viewport proof includes390×400 keyboard-menu interaction and1440×400
pointer/menu interaction. Real touch/IME and the live app-header/table composition
remain separate unverified items in the Notion matrix.


Table-axis hover placement reserves the actual app header's bottom edge before
choosing above-table or gutter slots. On short screens with a tall first cell,
row and column controls use separate vertical slots. The existing8px gutter boundary remains unchanged. The fixture nests the reading
container inside the page shell, matching the real application.
The real-header fixture checks both control hit-testing and text Range overlap;
a successful standalone editor layout does not prove this composition.

Для focus inline prose native scroll-padding учитывает нижнюю mobile navigation и общие visual-viewport/safe-area tokens. После keyboard/input reveal читает реальные bounds и VisualViewport, не меняя document/selection/history. Pinch zoom, IME composition и read-only исключают коррекцию. Manual scrolling не запускает обратный переход к caret. Проверки браузера не заменяют real iOS/Telegram keyboard validation.

Тот же native caret contract действует на plaintext InlineTextField, включая пустые строки; wheel/touch intent отменяет отложенное раскрытие. Табличные hover growth controls доступны от1024px, всегда48px/20px с общими ControlBar shapes и реальными chrome bounds. На мобильных действия остаются в существующем меню; новый постоянный toolbar или независимый vertical scroller не добавляется.

Column resize separators используют отдельный body portal и видимые viewport/chrome bounds. До768px они не выводятся: колонки читаются последовательно. Preview не меняет данные; source/access/composition/pointer interruption отменяют его. Нативные клавиатуры iOS/Telegram этим desktop pointer/Chrome smoke не проверены.

Меню выравнивания изображения использует shared VisualViewport boundary, пересечённую с низом фактической `.global-app-chrome` и верхом видимой `.mobile-app-navigation`. Три icon actions остаются48×48/20px, gap8, popup padding16. Граница следует viewport/panning без локальных navigation tokens. Проверка390×400 и simulated220px/offset96 не является проверкой физической iOS/Telegram клавиатуры.

Desktop product drawers consistently enter from the right without an extra
swipe-handle rail. This keeps header, fields and footer on the same 16px inset
regardless of the caller's historical `showSwipeHandle`/direction props. The
product wrapper owns this choice; mobile forms retain their native-page contract
and upstream drawers keep gesture support.

## Единый выбор даты во всех формах

`PlanningDatePicker` используется также в профиле, событии Wishlist, курсах,
конференциях, коучинге, препаратах и тренировках. В форме выбор даты заполняет
свою колонку и использует высоту, скругление, рамку, фон и внутренние отступы
текстового поля. В навигации To Do и здоровья используется
`appearance="navigation"` с геометрией ControlBar. Нативных date inputs нет.
`min`/`max` задают включительные локальные date keys; недоступные дни нельзя
выбрать, а день рождения ограничен текущей локальной датой. `disabled`
блокирует открытие и закрывает уже открытый picker без изменения черновика.
`aria-invalid` сохраняет состояние поля. Необязательные даты имеют общую
очистку; обязательная дата тренировки не очищается, Save сохраняет свой guard.
На мобильном выбор/очистка применяются после закрытия вложенной history entry;
Back отменяет выбор, сохраняя текст родительской формы. На desktop остаётся
shadcn Calendar в Popover. `test:dates` проверяет все семь реальных форм на
320–1920px, короткие mobile/desktop, границы min/max, keyboard и disabled.

## Переход из сторис к настройкам

`form-surface.Drawer` принимает `onAfterClose`: на мобильном вызывает его через `MobileFormScreen` после восстановления исходной Router/history записи, на desktop — через `onOpenChangeComplete(false)` примитива. Открывать следующий экран следует из этого callback, а не из нулевого таймера одновременно с закрытием. `MobileFormPages` охватывает `ProfileEditorProvider`, чтобы настройки, открытые из сторис или имени владельца, имели тот же нативный history/portal host. Сторис используют form-owned primary submit и общий Footer; это сохраняет контраст основной кнопки в тёмной теме. Контракт сторис: `docs/stories.md`.


## Вложенные разделы профиля

Настройки профиля открывают отдельные экраны персональной информации, визитки
и QR-кода, инвайтов, OpenRouter и Yandex ID. В личном аккаунте также доступны
«Настроение» и «Внешние вишлисты». На телефоне эти экраны используют историю
`MobileFormPages`, а на компьютере открываются внутри боковой панели. «Назад»
возвращает к пункту меню. Черновики персональных данных, внешних вишлистов
и OpenRouter сохраняются при переходах через меню. Кнопка «Сохранить» в разделе
внешних вишлистов сохраняет ссылки и запускает импорт из новых или изменённых
ссылок OhMyWishes и Яндекс Маркета. Раздел остаётся открытым и показывает
результат под соответствующим полем. Уже сохранённую ссылку можно импортировать
повторно отдельной кнопкой. Импорт добавляет новые приватные айтемы в «Товары»
с проверкой дублей по источнику. Ошибка чтения оставляет ссылку сохранённой.
Для длинных списков Яндекс Маркета интерфейс сообщает, если получена только
первая страница. Для Ozon и WB доступны ссылки на списки.
Над меню настройки показывают тот же портрет и тот же заголовок имени, что и вишлист.
На телефоне они остаются на своих местах при открытии настроек. Заголовок
«Настройки профиля» занимает высоту верхней панели с учётом безопасной зоны.
На компьютере портрет и имя располагаются по центру правой панели.
Клик по фото открывает системный выбор файла. После выбора обновляется только
аватар. Настройки остаются открытыми вместе с черновиками. Кнопка выхода 48×48 находится справа
от сохранения персональных данных в общем `ControlBar`.

В разделе Yandex ID «Сделать копию» занимает место основного действия в
том же футере. Пока есть несохранённые изменения, переход к Яндексу скрыт.
Экран результата после привязки показывает ход копирования и действия
повтора или возврата без плавающих кнопок приложения. Это проверяется
в `test:profile`, в том числе в коротком мобильном окне.

В OpenRouter «Сохранить изменения» и круглая кнопка отключения ключа 48×48
стоят в общем футере за пределами прокручиваемых полей. На телефоне слева
в этом ряду находится «Назад». Узкая кнопка сохранения использует подпись
«Сохранить» с полным доступным именем.

Пункты меню при наведении сохраняют исходные цвета. При навигации клавишей Tab
видна рамка фокуса. «Финансы» открывают общий кошелёк внутри настроек профиля.
На компьютере вкладки находятся над телом текущей шторы и остаются доступны,
когда её содержимое прокручивается. На телефоне вкладки и содержимое идут
в одном документе с нижней кнопкой «Назад». «Назад» возвращает фокус к пункту
«Финансы». Форма перевода использует общий футер с кнопкой отправки и возвратом
к балансу. «К кошельку» возвращает фокус на «Отправить роллы» при смене
содержимого шторы. Escape или «Назад» затем возвращают фокус на «Финансы».
Прямой адрес кошелька `/app/rolls` доступен отдельно.
Квитанция из журнала «Финансов» открывает следующий слой той же правой
шторы на компьютере и следующую страницу на телефоне. Возврат восстанавливает
прокрутку журнала и фокус на исходной операции.
Во вложенных шторах «Импорт покупок» и «Подарочная карта» стрелка «Назад»
стоит слева от заголовка. На телефоне её показывает общий нижний ряд формы.
При возврате фокус восстанавливается на кнопке в предыдущем разделе профиля.
В подарочной карте стрелка на шагах
пополнения и отправки ведёт к предыдущему шагу. На телефоне этот переход
задаёт `onBack` общего футера. «Назад» браузера закрывает всю форму карты.
«Заказы» и ссылка на магазин подарочной карты закрывают настройки перед
переходом. Пункты «Заказы» и «Финансы» блокируются, пока есть несохранённые
персональные данные, ссылки на вишлисты или активная операция.
`npm run test:profile` проверяет форму на девяти размерах без запросов к API.

В Kanban меню карточек и списков на телефоне используют `Drawer mobileDrawer`
с ручкой и одним прокручиваемым `DrawerBody`. Выбор списка заменяет содержимое
шторки. Редактор открывается после завершения закрытия через `onAfterClose`.

Карточка места в каталоге до 768 px использует `ContentPage` и
`ContentPageActions`. Параметр `place` задаёт страницу и поддерживает прямые
ссылки. Галерея и сведения прокручиваются вместе с документом, внизу остаются
«Назад» и доступное действие. Каталог сохраняется в DOM и временно скрыт.
Возврат восстанавливает прокрутку и фокус на карточке. От 768 px используется
правая панель.

В Вишлисте до 768 px троеточие в сетке и в деталях желания открывает `Drawer mobileDrawer`. Выбор списка или группы заменяет содержимое этой же шторки. Редактор и подтверждение удаления открываются после её закрытия.
