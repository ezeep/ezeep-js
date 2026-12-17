# ezp-root

## Signing in through the host page (`tokenProvider`)

A host page that already has an access token for its signed-in user can lend
it to the widget. The widget then uses that token for the print API and does
not ask the user to sign in, so its sign-in pop-up never opens.

`tokenProvider` is a JS property, not an attribute. Set it to a function that
returns a promise of the access token, or of `null` when nobody is signed in.
The widget calls it with one argument, an object, which a function that
needs nothing from it can leave out (see `rejected` below).

```html
<ezp-printing id="printing" clientid="..." redirecturi="..." trigger="button" hidelogin>
</ezp-printing>

<script>
  const printing = document.getElementById('printing')
  printing.tokenProvider = async ({ rejected }) => {
    // Whatever the host page signs its users in with. The widget says which
    // token the API turned down, so a cached one isn't handed back.
    const session = await hostAuth.getSession({ forceRefresh: rejected !== undefined })
    return session ? session.accessToken : null
  }
</script>
```

What the function has to do

- Answer quickly. The widget waits for it when a flow starts, so return a
  cached token, and go to the network only when that token is about to expire.
  The widget waits 20 seconds at most. After that it carries on as if the
  promise had rejected, an answer that comes later is ignored, and the next
  time it needs a token it asks again.
- Answer `null` when nobody is signed in, and only then. The widget then
  forgets the token it was given and falls back to its own sign-in, as without
  a provider. That includes a session of the widget's own that is stored on
  this browser from an earlier sign-in through the widget's pop-up: the widget
  uses it without asking, and it may be another person's. The same goes for a
  rejection or a wait that runs out when there is no token to keep (see the
  next point). This happens whenever nobody is signed in on the host, not
  only after its sign-out code ran: when the host's own session simply
  expires, or its user signs out in another tab, the function answers `null`,
  and the widget may then print with such a stored session. A host that
  doesn't want that should clear that session, by calling `logOut()` when its
  own user signs out or switches account. A host that adopts `tokenProvider`
  on a page that used the widget's pop-up sign-in before should also clear,
  once, what its users' browsers may still hold from then: the `localStorage`
  keys `refreshToken`, `isAuthorized` and `access_token` of its origin. Then an
  older pop-up session can't stand in for its user.
- Reject when the token can't be had just now, say the host's own token
  service can't be reached. The widget keeps the token the same function gave
  earlier, so a flow that is under way carries on with it, until the next
  answer replaces it; a 401 from the print API makes it ask again. Without a
  token from that function to keep, a rejection is the same as `null`. A new
  function has none yet: the token the function it replaced gave is dropped
  when the new one is set (see "Assign the property once").
- Return the token that is current at the time. The widget asks when it loads,
  at the start and end of each flow, every 30 minutes, when the element comes
  back on the page after it was moved, and after the print API or the account
  service answers a request with 401. A user who switched account or
  organization in between is picked up by the next flow.
- Don't hand back a token the API has rejected. When the print API or the
  account service answers 401 to a request made with the token the function
  gave, the widget remembers that token, and from then on calls the function
  with `{ rejected: '<that token>' }` instead of `{}`, until it answers with
  another one. A function that caches its token should then get a new one
  rather than return the cached one. The widget won't use the rejected token
  again: answering with it counts as `null`, and so does a rejection or a wait
  that runs out while it is the only token the function gave. When the
  widget's own check of the session is the request that was answered 401, it
  asks once more straight away, so a new token, or a session of the widget's
  own, gets the user through without signing in.

What the widget does with it

- The token is kept in memory only. Nothing about it is written to
  `localStorage`, and the widget does not refresh or revoke it.
- With `hidelogin`, a user who is signed in on the host goes straight to the
  print options, whatever the `trigger` (`custom` included). When the provider
  has no token and there is no session of the widget's own, `trigger="button"`
  and `"file"` show the sign-in dialog instead of opening the sign-in pop-up
  straight away: the flow waited for the provider, and after that wait a
  browser may block a pop-up the user's click opened. The dialog's button
  opens it. Without a provider nothing waits, and the pop-up opens at once as
  before. Also without a provider, `trigger="custom"` goes straight on only
  once the widget holds a token for the session it remembers from an earlier
  visit, not on the stored hint alone; until then it shows the sign-in dialog,
  as before.
- While the sign-in step waits for the user, a session that turns up another
  way moves the flow on to the print options by itself, once the widget's
  check of the session has accepted its token: the provider has a token at
  the 30-minute renewal, the host sets a new `tokenProvider`, or the host
  calls `checkAuth()`, say right after its own sign-in. A token the API turns
  down leaves the sign-in step as it was. A sign-in pop-up that is still open
  is closed when the flow moves on, and a code it sends afterwards is
  ignored. A code it sent just before, whose exchange is still out then,
  doesn't replace the provider's token when it lands either: the session it
  gives is only stored, as a session of the widget's own (see `null` above).
  A `code` the host handed in that could not be exchanged yet still
  holds the flow on the sign-in dialog, since it may be for another account.
  The same holds without a provider. There too only that check, or a sign-in
  through the pop-up, moves the flow on, so a session the widget remembers
  from an earlier visit counts once the check has accepted it, and one the
  API no longer accepts leaves the sign-in step as it was.
- `logOut()` signs the user out of the widget only. The next flow asks the
  provider again, so have it answer `null` to keep the user signed out. For
  the same reason the user menu in the print options does not show "Log out"
  while the widget is signed in with the provider's token. It does show it
  for a session of the widget's own, say after the provider answered `null`
  and the user signed in through the pop-up.
- Assign the property once. Each new function makes the widget check the
  session again, which asks the provider and calls the print API, so a
  framework that passes a fresh arrow function on every render pays for a
  check on every render, and costs the widget the token the previous one
  gave. A new function may be for another account, say after an account or
  environment switch, so the widget stops using the previous function's
  token as soon as the new one is set, and waits for the new one's answer. A
  flow that is starting waits for that answer too. Print options that are
  open stay open meanwhile, and a print started before the new function has
  answered fails with "Print failed". Once the widget's check of the session
  has accepted the new function's token, the print options load again for
  that account: its printers, its user's name and the printer selected. The
  same happens when a session of the widget's own takes over from the
  provider's token, or the other way round. A new token from the same
  function loads nothing again, and setting the same function again changes
  nothing.
- Setting `tokenProvider` to `undefined`, or taking the element off the page,
  makes the widget forget that provider and the token it gave, unless
  another element on the page still has the same function. A check of the
  session that was under way with that token is done again with what applies
  then, so a flow goes on to the sign-in step rather than to the print
  options.
- Moving the element to another parent in one go, as frameworks do when they
  reorder, is not taking it off: the provider and its token stay. Whenever the
  element comes back on the page, moved or put back later, it checks the
  session again (which asks the provider) and starts its 30-minute renewal
  again. Print options that were open load again once that check is in.
  Without a provider a move drops nothing, so the widget only starts its
  30-minute refresh again and sends no request for it.

<!-- Auto Generated Below -->


## Properties

| Property          | Attribute         | Description                                                                                                                                                                                                                                                                                  | Type                                                                                       | Default     |
| ----------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ----------- |
| `appearance`      | `appearance`      |                                                                                                                                                                                                                                                                                              | `"dark" \| "light" \| "system"`                                                            | `'system'`  |
| `authapihosturl`  | `authapihosturl`  |                                                                                                                                                                                                                                                                                              | `string`                                                                                   | `undefined` |
| `clientid`        | `clientid`        |                                                                                                                                                                                                                                                                                              | `string`                                                                                   | `undefined` |
| `code`            | `code`            |                                                                                                                                                                                                                                                                                              | `string`                                                                                   | `undefined` |
| `custom`          | `custom`          |                                                                                                                                                                                                                                                                                              | `boolean`                                                                                  | `undefined` |
| `filedata`        | `filedata`        |                                                                                                                                                                                                                                                                                              | `string`                                                                                   | `undefined` |
| `fileid`          | `fileid`          |                                                                                                                                                                                                                                                                                              | `string`                                                                                   | `undefined` |
| `filename`        | `filename`        |                                                                                                                                                                                                                                                                                              | `string`                                                                                   | `''`        |
| `filetype`        | `filetype`        |                                                                                                                                                                                                                                                                                              | `string`                                                                                   | `undefined` |
| `fileurl`         | `fileurl`         |                                                                                                                                                                                                                                                                                              | `string`                                                                                   | `undefined` |
| `hideheader`      | `hideheader`      |                                                                                                                                                                                                                                                                                              | `boolean`                                                                                  | `false`     |
| `hidelogin`       | `hidelogin`       |                                                                                                                                                                                                                                                                                              | `boolean`                                                                                  | `undefined` |
| `hidemenu`        | `hidemenu`        |                                                                                                                                                                                                                                                                                              | `boolean`                                                                                  | `false`     |
| `language`        | `language`        |                                                                                                                                                                                                                                                                                              | `string`                                                                                   | `''`        |
| `printapihosturl` | `printapihosturl` |                                                                                                                                                                                                                                                                                              | `string`                                                                                   | `undefined` |
| `redirecturi`     | `redirecturi`     |                                                                                                                                                                                                                                                                                              | `string`                                                                                   | `undefined` |
| `seamless`        | `seamless`        |                                                                                                                                                                                                                                                                                              | `boolean`                                                                                  | `false`     |
| `theme`           | `theme`           |                                                                                                                                                                                                                                                                                              | `"blue" \| "cyan" \| "green" \| "orange" \| "pink" \| "red" \| "teal" \| "violet"`         | `'cyan'`    |
| `tokenProvider`   | --                | Lets a host page that already has an access token for its signed-in user lend it to the widget, so the user is not asked to sign in again. A function returning a promise of the token, or of `null` when nobody is signed in. Set it as a JS property; it has no attribute. See the readme. | `((request: { rejected?: string \| undefined; }) => Promise<string \| null>) \| undefined` | `undefined` |
| `trigger`         | `trigger`         |                                                                                                                                                                                                                                                                                              | `"button" \| "custom" \| "file"`                                                           | `undefined` |


## Events

| Event           | Description                                                                                                                                                                                                                                                                                                                                                                                                                                     | Type                |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| `printFinished` | Fired when the print flow reaches an end state and the host may dismiss the component: a print job was submitted, or the user cancelled on the upload card, the sign-in dialog (with files pending) or the print options card. A cancel on the print options card returns to the upload card when there is one (`trigger="file"`), so it doesn't end the flow there. It does not mean a job was printed — check for that on the print API side. | `CustomEvent<void>` |


## Methods

### `checkAuth() => Promise<boolean>`



#### Returns

Type: `Promise<boolean>`



### `getAuthUri() => Promise<string>`



#### Returns

Type: `Promise<string>`



### `getSasUri() => Promise<string>`



#### Returns

Type: `Promise<string>`



### `logOut() => Promise<void>`



#### Returns

Type: `Promise<void>`



### `open() => Promise<void>`


Public methods

#### Returns

Type: `Promise<void>`



### `setAuthRefreshToken(refreshToken: string) => Promise<void>`



#### Parameters

| Name           | Type     | Description |
| -------------- | -------- | ----------- |
| `refreshToken` | `string` |             |

#### Returns

Type: `Promise<void>`




## Dependencies

### Depends on

- [ezp-upload](../ezp-upload)
- [ezp-icon-button](../ezp-icon-button)
- [ezp-auth](../ezp-auth)
- [ezp-printer-selection](../ezp-printer-selection)
- [ezp-dialog](../ezp-dialog)

### Graph
```mermaid
graph TD;
  ezp-printing --> ezp-upload
  ezp-printing --> ezp-icon-button
  ezp-printing --> ezp-auth
  ezp-printing --> ezp-printer-selection
  ezp-printing --> ezp-dialog
  ezp-upload --> ezp-icon
  ezp-upload --> ezp-label
  ezp-upload --> ezp-text-button
  ezp-upload --> ezp-file-name
  ezp-text-button --> ezp-label
  ezp-file-name --> ezp-label
  ezp-icon-button --> ezp-icon
  ezp-auth --> ezp-dialog
  ezp-auth --> ezp-status
  ezp-dialog --> ezp-icon-button
  ezp-dialog --> ezp-icon
  ezp-dialog --> ezp-label
  ezp-dialog --> ezp-text-button
  ezp-status --> ezp-icon
  ezp-status --> ezp-label
  ezp-status --> ezp-text-button
  ezp-printer-selection --> ezp-status
  ezp-printer-selection --> ezp-label
  ezp-printer-selection --> ezp-icon-button
  ezp-printer-selection --> ezp-icon
  ezp-printer-selection --> ezp-file-name
  ezp-printer-selection --> ezp-select
  ezp-printer-selection --> ezp-stepper
  ezp-printer-selection --> ezp-input
  ezp-printer-selection --> ezp-text-button
  ezp-printer-selection --> ezp-user-menu
  ezp-select --> ezp-backdrop
  ezp-select --> ezp-icon
  ezp-select --> ezp-label
  ezp-stepper --> ezp-icon
  ezp-stepper --> ezp-label
  ezp-input --> ezp-icon
  ezp-input --> ezp-label
  ezp-user-menu --> ezp-backdrop
  ezp-user-menu --> ezp-label
  ezp-user-menu --> ezp-icon-button
  ezp-user-menu --> ezp-icon
  style ezp-printing fill:#f9f,stroke:#333,stroke-width:4px
```

----------------------------------------------


