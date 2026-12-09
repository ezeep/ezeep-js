import { E2EPage, EventSpy } from '@stencil/core/testing'
import {
  PRINTERS,
  PRINTER_PROPERTIES,
  PRINT_HOST,
  SELECT,
  chooseFiles,
  click,
  currentStatus,
  fireTokenRenewal,
  getAuthState,
  getCalls,
  getPopup,
  getStorage,
  jsonBody,
  liveTokenRenewals,
  moveWidget,
  openPrinting,
  formBody,
  pause,
  postAuthCode,
  providerCalls,
  providerRequests,
  releaseProvider,
  removeFiles,
  selectValue,
  setProvider,
  updateBackend,
  waitFor,
  waitForCall,
  waitForInstance,
  waitForPrintOptions,
  waitForProviderCall,
} from '../../testing/mock-backend'

/**
 * End-to-end (real headless browser, faked network): `<ezp-printing>` given a
 * `tokenProvider` by a host page that already has an access token for its
 * signed-in user. The widget then uses that token instead of its own sign-in.
 */

const AUTH = 'ezp-printing >>> ezp-auth'
const UPLOAD = 'ezp-printing >>> ezp-upload'
const OPTIONS = 'ezp-printing >>> ezp-printer-selection'
const MENU = `${OPTIONS} >>> ezp-user-menu`
const DIALOG_ACTION = `${AUTH} >>> ezp-dialog >>> #footer ezp-text-button`

const HOST_TOKEN = 'host-token-1'
const byUrl = {
  fileurl: 'https://files.e2e.test/doc.pdf',
  filetype: 'pdf',
  filename: 'doc.pdf',
}

/** Call a public method of the component from the host page. */
const call = <T = unknown>(page: E2EPage, method: string, ...args: unknown[]): Promise<T> =>
  page.$eval(
    'ezp-printing',
    (el: any, name, params) => el[name as string](...(params as unknown[])),
    method,
    args,
  ) as Promise<T>

/** Pick a file on the upload card and press "Continue". */
async function continueWith(page: E2EPage, name = 'report.pdf'): Promise<void> {
  await chooseFiles(page, name)
  await click(page, `${UPLOAD} >>> #continue`)
}

/**
 * Note, on every frame from now on, what the sign-in step shows: `status`, or
 * `dialog:<instance>`. Catches a screen that was up for a single frame.
 */
async function watchSignInStep(page: E2EPage): Promise<void> {
  await page.evaluate(() => {
    const seen = new Set<string>()
    ;(window as any).__ezpSignInScreens = seen
    const look = () => {
      const auth = document.querySelector('ezp-printing')?.shadowRoot?.querySelector('ezp-auth')
      const root = auth?.shadowRoot
      if (root) {
        root.querySelectorAll('ezp-dialog').forEach((el: any) => seen.add(`dialog:${el.instance}`))
        if (root.querySelector('ezp-status')) seen.add('status')
      }
      requestAnimationFrame(look)
    }
    look()
  })
}

const signInScreens = (page: E2EPage): Promise<string[]> =>
  page.evaluate(() => Array.from((window as any).__ezpSignInScreens as Set<string>))

/** Status of a `fetch` the host page makes itself. */
const hostFetch = (page: E2EPage, url: string): Promise<number> =>
  page.evaluate((target: string) => fetch(target).then((response) => response.status), url)

/**
 * Wait until the flow has settled on a step, and say which: the print
 * options, the login dialog, or the sign-in pop-up.
 */
async function settledOn(page: E2EPage): Promise<'print-options' | 'login-dialog' | 'pop-up'> {
  const handle = await page.waitForFunction(
    () => {
      const root = document.querySelector('ezp-printing')!.shadowRoot!
      if (root.querySelector('ezp-printer-selection')) return 'print-options'
      if ((window as any).__ezpMock.popupOpens > 0) return 'pop-up'
      const auth = root.querySelector('ezp-auth')?.shadowRoot
      const dialogs = auth ? Array.from(auth.querySelectorAll('ezp-dialog')) : []
      return dialogs.some((el: any) => el.instance === 'login') ? 'login-dialog' : false
    },
    { timeout: 30000 },
  )
  await page.waitForChanges()
  return (await handle.jsonValue()) as 'print-options' | 'login-dialog' | 'pop-up'
}

/** Wait until every request the page has made so far has been answered. */
const allAnswered = (page: E2EPage): Promise<unknown> =>
  page.waitForFunction(
    () => ((window as any).__ezpMock.calls as Array<{ done: boolean }>).every((c) => c.done),
    { timeout: 30000 },
  )

const REJECTED = 'rejected-host-token'
const FRESH = 'fresh-host-token'

describe('ezp-printing with a host token provider (e2e)', () => {
  afterAll(removeFiles)

  it('prints with the host’s token: no popup, no token endpoint, nothing stored', async () => {
    const page = await openPrinting({
      hostTokens: [HOST_TOKEN],
      tokenProvider: { answer: HOST_TOKEN },
      printers: [PRINTERS[0]],
      attrs: { hidelogin: true },
    })

    await continueWith(page)
    await waitForPrintOptions(page)
    await click(page, `${OPTIONS} >>> #print`)
    await waitForInstance(page, 'ezp-status', 'print-success')

    expect((await getPopup(page)).opens).toBe(0)
    expect(await getCalls(page, 'AccessToken')).toEqual([])
    for (const key of ['refreshToken', 'isAuthorized', 'access_token']) {
      expect(await getStorage(page, key)).toBeNull()
    }
    for (const route of ['GetPrinter', 'PrepareUpload', 'Print', 'Status']) {
      const calls = await getCalls(page, route)
      expect(calls.length).toBeGreaterThan(0)
      calls.forEach((made) => expect(made.headers.authorization).toBe(`Bearer ${HOST_TOKEN}`))
    }
  })

  it('waits for a provider that is still answering when "Continue" is pressed', async () => {
    // Nobody was signed in on the host when the page loaded.
    const page = await openPrinting({
      hostTokens: [HOST_TOKEN],
      tokenProvider: { answer: null },
      attrs: { hidelogin: true },
    })
    await setProvider(page, { answer: HOST_TOKEN, hold: true })
    const asked = await providerCalls(page)
    await watchSignInStep(page)

    await continueWith(page)
    await waitForProviderCall(page, asked + 1)
    await waitFor(page, `${AUTH} >>> ezp-status`)

    // Undecided: no popup, which hidelogin would otherwise open straight away.
    expect((await getPopup(page)).opens).toBe(0)
    expect(await page.find(OPTIONS)).toBeNull()

    await setProvider(page, { hold: false })
    await releaseProvider(page)
    await waitForPrintOptions(page)

    expect((await getPopup(page)).opens).toBe(0)
    expect(await signInScreens(page)).toEqual(['status'])
    const [printers] = await getCalls(page, 'GetPrinter')
    expect(printers.headers.authorization).toBe(`Bearer ${HOST_TOKEN}`)
  })

  it('shows only the processing status until the provider answers, without hidelogin', async () => {
    const page = await openPrinting({
      hostTokens: [HOST_TOKEN],
      tokenProvider: { answer: null },
      printers: [PRINTERS[0]],
    })
    await setProvider(page, { answer: HOST_TOKEN, hold: true })
    const asked = await providerCalls(page)
    await watchSignInStep(page)

    await continueWith(page)
    await waitForProviderCall(page, asked + 1)
    await waitFor(page, `${AUTH} >>> ezp-status`)

    // Undecided: the sign-in dialog would ask a user who may well be signed in.
    expect(await page.find(`${AUTH} >>> ezp-dialog`)).toBeNull()
    expect(await signInScreens(page)).toEqual(['status'])

    await setProvider(page, { hold: false })
    await releaseProvider(page)
    // Signed in now. Without hidelogin the dialog asks to continue, as for any
    // signed-in user, and its button goes straight on.
    await waitForInstance(page, 'ezp-dialog', 'login')
    expect(await signInScreens(page)).toEqual(['status', 'dialog:login'])
    await click(page, DIALOG_ACTION)
    await waitForPrintOptions(page)
    expect((await getPopup(page)).opens).toBe(0)
  })

  it('asks for a fresh click before the sign-in pop-up when the provider has no token, with hidelogin', async () => {
    const page = await openPrinting({
      tokenProvider: { answer: null },
      printers: [PRINTERS[0]],
      attrs: { hidelogin: true },
    })
    // The provider takes its time, say for a silent refresh, and then has no token.
    await setProvider(page, { hold: true })
    const asked = await providerCalls(page)
    await watchSignInStep(page)

    await continueWith(page)
    await waitForProviderCall(page, asked + 1)
    await waitFor(page, `${AUTH} >>> ezp-status`)
    await setProvider(page, { hold: false })
    await releaseProvider(page)

    // After that wait, the click that started the flow may no longer count
    // for a pop-up. The dialog's button is a fresh one.
    await waitForInstance(page, 'ezp-dialog', 'login')
    expect((await getPopup(page)).opens).toBe(0)
    expect(await signInScreens(page)).toEqual(['status', 'dialog:login'])

    await click(page, DIALOG_ACTION)
    expect((await getPopup(page)).opens).toBe(1)
    await postAuthCode(page)
    await waitForPrintOptions(page)
  })

  it('waits for a provider the host replaced while it was being asked', async () => {
    const page = await openPrinting({
      hostTokens: [HOST_TOKEN],
      tokenProvider: { answer: null },
      printers: [PRINTERS[0]],
      attrs: { hidelogin: true },
    })
    await setProvider(page, { answer: HOST_TOKEN, hold: true })
    const asked = await providerCalls(page)
    await continueWith(page)
    await waitForProviderCall(page, asked + 1)

    // The host assigns a new function, say after an organization switch or on
    // a re-render, and it answers after the one it replaced.
    await page.$eval(
      'ezp-printing',
      (el: any, token) =>
        (el.tokenProvider = () => new Promise((resolve) => setTimeout(() => resolve(token), 1500))),
      HOST_TOKEN,
    )
    await releaseProvider(page)

    // Whichever comes first: the pop-up, or the print options.
    await page.waitForFunction(
      () =>
        (window as any).__ezpMock.popupOpens > 0 ||
        !!document.querySelector('ezp-printing')!.shadowRoot!.querySelector('ezp-printer-selection'),
    )
    expect((await getPopup(page)).opens).toBe(0)
    await waitForPrintOptions(page)
    const [printers] = await getCalls(page, 'GetPrinter')
    expect(printers.headers.authorization).toBe(`Bearer ${HOST_TOKEN}`)
  })

  it.each([
    ['answers null', null],
    ['rejects', 'reject' as const],
  ])('signs in as usual when the provider %s and nothing is stored', async (_, answer) => {
    const page = await openPrinting({ tokenProvider: { answer }, printers: [PRINTERS[0]] })

    expect(await call<boolean>(page, 'checkAuth')).toBe(false)
    await continueWith(page)
    await waitForInstance(page, 'ezp-dialog', 'login')
    expect((await getPopup(page)).opens).toBe(0)
    expect(await getCalls(page, 'AccessToken')).toEqual([])

    await click(page, DIALOG_ACTION)
    expect((await getPopup(page)).opens).toBe(1)

    // The widget's own session carries the flow from here.
    await postAuthCode(page)
    await waitForPrintOptions(page)
    const [printers] = await getCalls(page, 'GetPrinter')
    expect(printers.headers.authorization).toMatch(/^Bearer access-token-\d+$/)
  })

  it('uses the token the provider gives when the next flow starts', async () => {
    const page = await openPrinting({
      hostTokens: ['host-token-a', 'host-token-b'],
      tokenProvider: { answer: 'host-token-a' },
      attrs: { hidelogin: true },
    })
    await continueWith(page)
    await waitForPrintOptions(page)
    await click(page, `${OPTIONS} >>> #cancel`)

    // Say the host's user switched organization in between.
    await setProvider(page, { answer: 'host-token-b' })
    await click(page, `${UPLOAD} >>> #continue`)
    await waitForCall(page, 'GetPrinter', 2)
    await waitForPrintOptions(page)

    const printers = await getCalls(page, 'GetPrinter')
    expect(printers.map((made) => made.headers.authorization)).toEqual([
      'Bearer host-token-a',
      'Bearer host-token-b',
    ])
  })

  it('keeps the token it was given when the provider fails for a moment', async () => {
    const page = await openPrinting({
      hostTokens: [HOST_TOKEN],
      tokenProvider: { answer: HOST_TOKEN },
      attrs: { hidelogin: true },
    })
    await continueWith(page)
    await waitForPrintOptions(page)
    await click(page, `${OPTIONS} >>> #cancel`)

    // The host's token source fails when the next flow asks. Only `null`
    // says nobody is signed in, so the token the widget holds carries on.
    await setProvider(page, { answer: 'reject' })
    const asked = await providerCalls(page)
    await click(page, `${UPLOAD} >>> #continue`)
    await waitForProviderCall(page, asked + 1)
    await waitForCall(page, 'GetPrinter', 2)
    await waitForPrintOptions(page)

    expect((await getPopup(page)).opens).toBe(0)
    const printers = await getCalls(page, 'GetPrinter')
    expect(printers.map((made) => made.headers.authorization)).toEqual([
      `Bearer ${HOST_TOKEN}`,
      `Bearer ${HOST_TOKEN}`,
    ])
  })

  it('asks the provider again after a 401 from the print API, not from other hosts', async () => {
    const page = await openPrinting({
      hostTokens: [HOST_TOKEN],
      tokenProvider: { answer: HOST_TOKEN },
      attrs: { hidelogin: true },
    })
    // The 401 handling is in place while the print options are open.
    await continueWith(page)
    await waitForPrintOptions(page)
    const asked = await providerCalls(page)

    expect(await hostFetch(page, 'https://elsewhere.e2e.test/api/me')).toBe(401)
    expect(await providerCalls(page)).toBe(asked)

    expect(await hostFetch(page, `https://${PRINT_HOST}/sfapi/GetPrinter/`)).toBe(401)
    await waitForProviderCall(page, asked + 1)
  })

  it('trigger="custom" with hidelogin goes straight to the print options', async () => {
    const page = await openPrinting({
      hostTokens: [HOST_TOKEN],
      tokenProvider: { answer: HOST_TOKEN },
      attrs: { trigger: 'custom', hidelogin: true, ...byUrl },
    })
    await watchSignInStep(page)

    await call(page, 'open')
    await waitForPrintOptions(page)

    expect(await signInScreens(page)).not.toContain('dialog:login')
    expect(await page.find(AUTH)).toBeNull()
    expect((await getPopup(page)).opens).toBe(0)
  })

  it('takes a provider set after the widget has loaded', async () => {
    const page = await openPrinting({ hostTokens: [HOST_TOKEN], attrs: { trigger: 'custom' } })
    expect(await call<boolean>(page, 'checkAuth')).toBe(false)

    await page.$eval(
      'ezp-printing',
      (el: any, token) => (el.tokenProvider = () => Promise.resolve(token)),
      HOST_TOKEN,
    )

    expect(await call<boolean>(page, 'checkAuth')).toBe(true)
    expect(await getStorage(page, 'isAuthorized')).toBe('false')
  })

  it('goes back to its own sign-in when the provider is taken away', async () => {
    const page = await openPrinting({
      hostTokens: [HOST_TOKEN],
      tokenProvider: { answer: HOST_TOKEN },
    })
    expect(await call<boolean>(page, 'checkAuth')).toBe(true)

    await page.$eval('ezp-printing', (el: any) => (el.tokenProvider = undefined))
    const asked = await providerCalls(page)

    // The host's token is gone from memory with it.
    expect(await call<boolean>(page, 'checkAuth')).toBe(false)
    await continueWith(page)
    await waitForInstance(page, 'ezp-dialog', 'login')
    expect(await providerCalls(page)).toBe(asked)
  })

  it('hides "Log out" in the user menu while it uses the host’s token', async () => {
    const page = await openPrinting({
      hostTokens: [HOST_TOKEN],
      tokenProvider: { answer: HOST_TOKEN },
      attrs: { hidelogin: true },
    })
    await continueWith(page)
    await waitForPrintOptions(page)

    // Logging out of the widget would last only until the next flow asks the
    // provider again.
    expect(await page.find(`${MENU} >>> #links`)).not.toBeNull()
    expect(await page.find(`${MENU} >>> a.link:not([href])`)).toBeNull()
    expect(await page.$$eval(`${MENU} >>> a.link[href]`, (links) => links.length)).toBe(2)
  })

  it('keeps "Log out" for a session of its own when the provider has no token', async () => {
    const page = await openPrinting({
      signedIn: true,
      tokenProvider: { answer: null },
      attrs: { hidelogin: true },
    })
    await continueWith(page)
    await waitForPrintOptions(page)

    expect(await page.find(`${MENU} >>> a.link:not([href])`)).not.toBeNull()
  })

  it('logOut() revokes nothing, and the next flow asks the provider again', async () => {
    const page = await openPrinting({
      hostTokens: [HOST_TOKEN],
      tokenProvider: { answer: HOST_TOKEN },
      attrs: { hidelogin: true },
    })

    await call(page, 'logOut')
    expect(await getCalls(page, 'Revoke')).toEqual([])

    await continueWith(page)
    await waitForPrintOptions(page)
  })
})

describe('ezp-printing with a provider token the API rejects (e2e)', () => {
  afterAll(removeFiles)

  it('lets the user sign in through the pop-up, and keeps that session afterwards', async () => {
    // Say the host's cached token was revoked by a sign-out elsewhere.
    const page = await openPrinting({
      tokenProvider: { answer: REJECTED },
      printers: [PRINTERS[0]],
      attrs: { hidelogin: true },
    })

    await continueWith(page)
    // The pop-up opens straight away, or from the login dialog's button when
    // the flow had to wait for its session check.
    const step = await settledOn(page)
    expect(['pop-up', 'login-dialog']).toContain(step)
    if (step === 'login-dialog') await click(page, DIALOG_ACTION)
    expect((await getPopup(page)).opens).toBe(1)
    await postAuthCode(page)
    await waitForPrintOptions(page)
    await waitForCall(page, 'GetPrinter')
    await allAnswered(page)

    // The re-check after signing in does not put the rejected token back.
    const printers = await getCalls(page, 'GetPrinter')
    printers.forEach((made) =>
      expect(made.headers.authorization).toMatch(/^Bearer access-token-\d+$/),
    )
    const before = (await getCalls(page, 'GetConfiguration')).length
    expect(await call<boolean>(page, 'checkAuth')).toBe(true)
    const configs = (await getCalls(page, 'GetConfiguration')).slice(before)
    configs.forEach((made) =>
      expect(made.headers.authorization).toMatch(/^Bearer access-token-\d+$/),
    )
    expect(await providerRequests(page)).toContainEqual({ rejected: REJECTED })
  })

  it('uses a stored session of its own instead, without the sign-in pop-up', async () => {
    const page = await openPrinting({
      signedIn: true,
      tokenProvider: { answer: REJECTED },
      printers: [PRINTERS[0]],
      attrs: { hidelogin: true },
    })
    await watchSignInStep(page)

    await continueWith(page)
    expect(await settledOn(page)).toBe('print-options')
    await waitForPrintOptions(page)
    await waitForCall(page, 'GetPrinter')

    expect((await getPopup(page)).opens).toBe(0)
    expect(await signInScreens(page)).toEqual(['status'])
    const grants = (await getCalls(page, 'AccessToken')).map(formBody)
    expect(grants.length).toBeGreaterThan(0)
    grants.forEach((grant) => expect(grant.grant_type).toBe('refresh_token'))
    const printers = await getCalls(page, 'GetPrinter')
    printers.forEach((made) =>
      expect(made.headers.authorization).toMatch(/^Bearer access-token-\d+$/),
    )
  })

  it('takes a fresh token from a provider that was told its token was rejected', async () => {
    const page = await openPrinting({
      hostTokens: [FRESH],
      tokenProvider: { answer: REJECTED, afterRejection: FRESH },
      printers: [PRINTERS[0]],
      attrs: { hidelogin: true },
    })

    await continueWith(page)
    expect(await settledOn(page)).toBe('print-options')
    await waitForPrintOptions(page)
    await waitForCall(page, 'GetPrinter')

    expect((await getPopup(page)).opens).toBe(0)
    expect(await getCalls(page, 'AccessToken')).toEqual([])
    const printers = await getCalls(page, 'GetPrinter')
    printers.forEach((made) => expect(made.headers.authorization).toBe(`Bearer ${FRESH}`))
    const requests = await providerRequests(page)
    // Asked plainly first; then told which token the API rejected.
    expect(requests[0]).toEqual({})
    expect(requests).toContainEqual({ rejected: REJECTED })
  })

  it('checkAuth() asks the provider once more after a 401, and sends the new token', async () => {
    const page = await openPrinting({ hostTokens: [FRESH], attrs: { trigger: 'custom' } })
    await page.$eval(
      'ezp-printing',
      (el: any, rejected, fresh) =>
        (el.tokenProvider = (request?: { rejected?: string }) =>
          Promise.resolve(request?.rejected === rejected ? fresh : rejected)),
      REJECTED,
      FRESH,
    )
    // The property's watcher runs a check of its own; start from a quiet page.
    await allAnswered(page)
    await pause(200)
    const before = (await getCalls(page, 'GetConfiguration')).length

    expect(await call<boolean>(page, 'checkAuth')).toBe(true)

    const configs = (await getCalls(page, 'GetConfiguration')).slice(before)
    expect(configs.map((made) => made.headers.authorization)).toEqual([
      `Bearer ${REJECTED}`,
      `Bearer ${FRESH}`,
    ])
  })

  it('checkAuth() asks once more at most, so a provider of rejected tokens cannot loop it', async () => {
    const page = await openPrinting({ attrs: { trigger: 'custom' } })
    await page.$eval('ezp-printing', (el: any) => {
      let n = 0
      el.tokenProvider = () => Promise.resolve(`never-valid-${++n}`)
    })
    await allAnswered(page)
    await pause(200)
    const before = (await getCalls(page, 'GetConfiguration')).length

    expect(await call<boolean>(page, 'checkAuth')).toBe(false)

    expect((await getCalls(page, 'GetConfiguration')).length - before).toBe(2)
  })
})

describe('ezp-printing with a provider withdrawn during the session check (e2e)', () => {
  afterAll(removeFiles)

  /** Start a flow whose session check is slow, and wait until it has called the print API. */
  async function continueSlowly(page: E2EPage): Promise<void> {
    await chooseFiles(page, 'report.pdf')
    const sent = (await getCalls(page, 'GetConfiguration')).length
    await updateBackend(page, { delay: 1500 })
    await click(page, `${UPLOAD} >>> #continue`)
    await page.waitForFunction(
      (n: number) =>
        (window as any).__ezpMock.calls.filter((c: any) => c.route === 'GetConfiguration').length >
        n,
      {},
      sent,
    )
  }

  it('shows the sign-in step, not the print options without a token', async () => {
    const page = await openPrinting({
      hostTokens: [HOST_TOKEN],
      tokenProvider: { answer: HOST_TOKEN },
      printers: [PRINTERS[0]],
      attrs: { hidelogin: true },
    })
    await continueSlowly(page)

    // Say the host signs its user out just then.
    await page.$eval('ezp-printing', (el: any) => (el.tokenProvider = undefined))

    expect(await settledOn(page)).toBe('login-dialog')
    await allAnswered(page)
    await pause(500)
    expect(await page.find(OPTIONS)).toBeNull()
    expect(await getCalls(page, 'GetPrinter')).toEqual([])
    expect((await getPopup(page)).opens).toBe(0)
  })

  it('ends with the new provider’s token when the host replaces the provider then', async () => {
    const page = await openPrinting({
      hostTokens: [HOST_TOKEN, 'host-token-2'],
      tokenProvider: { answer: HOST_TOKEN },
      printers: [PRINTERS[0]],
      attrs: { hidelogin: true },
    })
    await continueSlowly(page)

    await page.$eval(
      'ezp-printing',
      (el: any) => (el.tokenProvider = () => Promise.resolve('host-token-2')),
    )

    expect(await settledOn(page)).toBe('print-options')
    await waitForCall(page, 'GetPrinter')
    await allAnswered(page)
    expect((await getPopup(page)).opens).toBe(0)
    const printers = await getCalls(page, 'GetPrinter')
    printers.forEach((made) => expect(made.headers.authorization).toBe('Bearer host-token-2'))
  })
})

describe('ezp-printing with a provider replaced by one that fails (e2e)', () => {
  afterAll(removeFiles)

  // The provider that does not answer is waited for 20 seconds.
  const SLOW_TEST_MS = 60000

  it.each([
    ['rejects', false],
    ['does not answer in time', true],
  ])(
    'drops the replaced provider’s token when the new one %s, and does not send it again',
    async (_, hangs) => {
      const page = await openPrinting({
        hostTokens: [HOST_TOKEN],
        tokenProvider: { answer: HOST_TOKEN },
        printers: [PRINTERS[0]],
      })
      expect(await call<boolean>(page, 'checkAuth')).toBe(true)
      const asked = await providerCalls(page)
      const checked = (await getCalls(page, 'GetConfiguration')).length
      const sent = (await getCalls(page)).length

      // Say the host switches its user's account or environment by assigning
      // a new function, whose own refresh then fails. Its first answer is
      // the one that counts; after that it rejects straight away.
      await page.$eval(
        'ezp-printing',
        (el: any, firstHangs) => {
          let first = true
          el.tokenProvider = () => {
            const hang = first && firstHangs
            first = false
            return hang ? new Promise(() => undefined) : Promise.reject(new Error('refresh failed'))
          }
        },
        hangs,
      )

      expect(await call<boolean>(page, 'checkAuth')).toBe(false)
      expect(await getAuthState(page)).toEqual({ isAuthorized: false, accessToken: '' })
      // The replaced function is not asked again, and its token is not sent.
      expect(await providerCalls(page)).toBe(asked)
      const configs = (await getCalls(page, 'GetConfiguration')).slice(checked)
      expect(configs.length).toBeGreaterThan(0)
      configs.forEach((made) => expect(made.headers.authorization).not.toBe(`Bearer ${HOST_TOKEN}`))

      // The next flow asks the user to sign in, without the old token.
      await continueWith(page)
      await waitForInstance(page, 'ezp-dialog', 'login')
      await allAnswered(page)
      expect(await page.find(OPTIONS)).toBeNull()
      expect(await getCalls(page, 'GetPrinter')).toEqual([])
      ;(await getCalls(page))
        .slice(sent)
        .forEach((made) => expect(made.headers.authorization).not.toBe(`Bearer ${HOST_TOKEN}`))
    },
    SLOW_TEST_MS,
  )
})

describe('ezp-printing with a provider replaced while the print options are open (e2e)', () => {
  afterAll(removeFiles)

  const NEW_TOKEN = 'host-token-2'
  /** The account the new function is for: other printers, another user. */
  const NEW_PRINTER = { id: 'printer-b', name: 'Branch Laser', location: 'Hamburg', is_queue: false }
  const NEW_USER = 'Max Mustermann'
  const switchable = {
    hostTokens: [HOST_TOKEN, NEW_TOKEN],
    tokenProvider: { answer: HOST_TOKEN },
    printers: [PRINTERS[0]],
    printerProperties: { ...PRINTER_PROPERTIES, [NEW_PRINTER.id]: PRINTER_PROPERTIES['printer-1'] },
    accounts: { [NEW_TOKEN]: { printers: [NEW_PRINTER], user: { display_name: NEW_USER } } },
    attrs: { hidelogin: true },
  }

  /** Wait until a print has an outcome on the print options, and say which. */
  async function printOutcome(page: E2EPage): Promise<string | null> {
    const deadline = Date.now() + 15000
    for (;;) {
      const status = await currentStatus(page)
      if (status && status !== 'print-processing') return status
      if (Date.now() > deadline) throw new Error(`No print outcome, still on "${status}"`)
      await pause(50)
    }
  }

  /** Wait until the widget holds `token` and a session check has accepted it. */
  async function signedInWith(page: E2EPage, token: string): Promise<void> {
    const deadline = Date.now() + 15000
    for (;;) {
      const state = await getAuthState(page)
      if (state.isAuthorized && state.accessToken === token) break
      if (Date.now() > deadline) throw new Error(`Not signed in with ${token}`)
      await pause(50)
    }
    await allAnswered(page)
  }

  /** The printer and the user name the print options show. */
  async function shownAccount(page: E2EPage): Promise<{ printer: string | null; user: unknown }> {
    const menu = await page.find(MENU)
    return {
      printer: await selectValue(page, SELECT.printer),
      user: menu ? await menu.getProperty('name') : null,
    }
  }

  /** Wait, up to 10 s, for the print options to show `wanted`; say what they show then. */
  async function shownAccountWithin(
    page: E2EPage,
    wanted: { printer: string; user: string },
  ): Promise<{ printer: string | null; user: unknown }> {
    const deadline = Date.now() + 10000
    let shown = await shownAccount(page)
    while (JSON.stringify(shown) !== JSON.stringify(wanted) && Date.now() < deadline) {
      await pause(100)
      shown = await shownAccount(page)
    }
    return shown
  }

  it.each([
    ['takes 1.5 s to answer', true],
    ['answers at once', false],
  ])(
    'loads the print options again for the new function’s account, and prints there with its token, when it %s',
    async (_, slow) => {
      const page = await openPrinting(switchable)
      await continueWith(page)
      await waitForPrintOptions(page)
      await allAnswered(page)
      expect(await shownAccount(page)).toEqual({ printer: 'Office Laser', user: 'Erika Mustermann' })
      const asked = await providerCalls(page)
      const sent = (await getCalls(page)).length

      // Say the host switches its user's account by assigning a new
      // function, which does a silent refresh first or answers from a cache.
      await page.$eval(
        'ezp-printing',
        (el: any, token, holds) => {
          const host = window as any
          host.__newProvider = { calls: 0, held: [] as Array<() => void> }
          el.tokenProvider = () => {
            host.__newProvider.calls++
            if (!holds) return Promise.resolve(token)
            return new Promise((resolve) => host.__newProvider.held.push(() => resolve(token)))
          }
        },
        NEW_TOKEN,
        slow,
      )
      await page.waitForFunction(() => (window as any).__newProvider.calls > 0)

      if (slow) {
        // The user presses Print before the new function has answered.
        await click(page, `${OPTIONS} >>> #print`)
        const outcome = await printOutcome(page)
        ;(await getCalls(page))
          .slice(sent)
          .forEach((made) => expect(made.headers.authorization).not.toBe(`Bearer ${HOST_TOKEN}`))
        expect(outcome).toBe('print-failed')

        await pause(1500)
        await page.evaluate(() =>
          (window as any).__newProvider.held.splice(0).forEach((resolve: () => void) => resolve()),
        )
      }
      await signedInWith(page, NEW_TOKEN)

      // The print options are those of the account the new function is for.
      const wanted = { printer: NEW_PRINTER.name, user: NEW_USER }
      expect(await shownAccountWithin(page, wanted)).toEqual(wanted)
      await waitForPrintOptions(page)
      await allAnswered(page)
      await click(page, `${OPTIONS} >>> #print`)

      expect(await printOutcome(page)).toBe('print-success')
      // The replaced function is not asked again, and its token is not sent.
      expect(await providerCalls(page)).toBe(asked)
      const since = (await getCalls(page))
        .slice(sent)
        .filter((made) => !['AccessToken', 'BlobUpload'].includes(made.route))
      since.forEach((made) => expect(made.headers.authorization).not.toBe(`Bearer ${HOST_TOKEN}`))
      for (const route of ['GetPrinter', 'UserInfo', 'PrepareUpload', 'Print', 'Status']) {
        const calls = since.filter((made) => made.route === route)
        expect(calls.length).toBeGreaterThan(0)
        expect(calls[calls.length - 1].headers.authorization).toBe(`Bearer ${NEW_TOKEN}`)
      }
      // The job went to the new account's printer.
      const prints = since.filter((made) => made.route === 'Print')
      prints.forEach((made) => expect(jsonBody(made).printerid).toBe(NEW_PRINTER.id))
    },
    60000,
  )

  it('keeps the print options as they are when the same function renews its token', async () => {
    const page = await openPrinting({ ...switchable, hostTokens: [HOST_TOKEN, FRESH] })
    await continueWith(page)
    await waitForPrintOptions(page)
    await allAnswered(page)
    // Marks the print options shown now, to tell whether they were replaced.
    await page.$eval('ezp-printing', (el: any) => {
      el.shadowRoot.querySelector('ezp-printer-selection').__seen = true
    })
    const loads = (await getCalls(page, 'GetPrinter')).length

    // The same function answers with a new token, at the 30-minute renewal
    // and when the host calls checkAuth(), which a session check accepts.
    await setProvider(page, { answer: FRESH })
    await fireTokenRenewal(page)
    expect(await call<boolean>(page, 'checkAuth')).toBe(true)
    await signedInWith(page, FRESH)
    await pause(500)

    expect(
      await page.$eval(
        'ezp-printing',
        (el: any) => el.shadowRoot.querySelector('ezp-printer-selection')?.__seen === true,
      ),
    ).toBe(true)
    expect(await getCalls(page, 'GetPrinter')).toHaveLength(loads)
    expect(await shownAccount(page)).toEqual({ printer: 'Office Laser', user: 'Erika Mustermann' })
  })
})

describe('ezp-printing sign-in, without a token provider (e2e)', () => {
  afterAll(removeFiles)

  it('trigger="custom" with hidelogin goes straight on for a stored session', async () => {
    const page = await openPrinting({
      signedIn: true,
      attrs: { trigger: 'custom', hidelogin: true, ...byUrl },
    })
    await watchSignInStep(page)

    await call(page, 'open')
    await waitForPrintOptions(page)

    expect(await signInScreens(page)).not.toContain('dialog:login')
    expect((await getPopup(page)).opens).toBe(0)
  })

  it('trigger="custom" with hidelogin still asks a signed-out user to sign in', async () => {
    const page = await openPrinting({ attrs: { trigger: 'custom', hidelogin: true, ...byUrl } })

    await call(page, 'open')
    await waitForInstance(page, 'ezp-dialog', 'login')

    // The popup needs the user's click on the dialog.
    expect((await getPopup(page)).opens).toBe(0)
  })

  it('logOut() signs out at once, without waiting for the access token to expire', async () => {
    const page = await openPrinting({ signedIn: true })
    expect(await call<boolean>(page, 'checkAuth')).toBe(true)

    await call(page, 'logOut')

    expect(await call<boolean>(page, 'checkAuth')).toBe(false)
  })
})

/**
 * What the widget shows now: the print options, the sign-in step's processing
 * status, one of its dialogs (by instance), or nothing.
 */
const shownNow = (page: E2EPage): Promise<string> =>
  page.evaluate(() => {
    const root = document.querySelector('ezp-printing')!.shadowRoot!
    if (root.querySelector('ezp-printer-selection')) return 'print-options'
    const auth = root.querySelector('ezp-auth')?.shadowRoot
    if (!auth) return 'nothing'
    if (auth.querySelector('ezp-status')) return 'status'
    const dialog = auth.querySelector('ezp-dialog') as any
    return dialog ? `dialog:${dialog.instance}` : 'nothing'
  })

/** Wait up to `timeout` ms for `wanted` to show, and say what shows then. */
async function shownWithin(page: E2EPage, wanted: string, timeout = 5000): Promise<string> {
  const deadline = Date.now() + timeout
  let shown = await shownNow(page)
  while (shown !== wanted && Date.now() < deadline) {
    await pause(100)
    shown = await shownNow(page)
  }
  return shown
}

describe('ezp-printing signed in some other way during the sign-in step (e2e)', () => {
  afterAll(removeFiles)

  /** trigger="custom" with hidelogin, the provider has no token: the login dialog. */
  async function customLoginDialog(): Promise<E2EPage> {
    const page = await openPrinting({
      hostTokens: [HOST_TOKEN],
      tokenProvider: { answer: null },
      printers: [PRINTERS[0]],
      attrs: { trigger: 'custom', hidelogin: true, ...byUrl },
    })
    await call(page, 'open')
    await waitForInstance(page, 'ezp-dialog', 'login')
    await allAnswered(page)
    return page
  }

  /** The print options, loaded with the host's token, reached once and without a pop-up of their own. */
  async function expectPrintOptionsWithHostToken(page: E2EPage, opens = 0): Promise<void> {
    expect(await shownWithin(page, 'print-options')).toBe('print-options')
    await waitForPrintOptions(page)
    await allAnswered(page)
    expect((await getPopup(page)).opens).toBe(opens)
    const printers = await getCalls(page, 'GetPrinter')
    expect(printers.map((made) => made.headers.authorization)).toEqual([`Bearer ${HOST_TOKEN}`])
  }

  it('trigger="custom" with hidelogin moves on when the 30-minute renewal brings a token', async () => {
    const page = await customLoginDialog()
    const successes = await page.spyOnEvent('authSuccess')

    // Say the host's user signs in on the host page while the dialog is up.
    await setProvider(page, { answer: HOST_TOKEN })
    expect(await fireTokenRenewal(page)).toBe(1)

    await expectPrintOptionsWithHostToken(page)
    expect(successes).toHaveReceivedEventTimes(1)
  })

  it('trigger="custom" with hidelogin moves on when the host sets a provider that has a token', async () => {
    const page = await openPrinting({
      hostTokens: [HOST_TOKEN],
      printers: [PRINTERS[0]],
      attrs: { trigger: 'custom', hidelogin: true, ...byUrl },
    })
    await call(page, 'open')
    await waitForInstance(page, 'ezp-dialog', 'login')

    await page.$eval(
      'ezp-printing',
      (el: any, token) => (el.tokenProvider = () => Promise.resolve(token)),
      HOST_TOKEN,
    )

    await expectPrintOptionsWithHostToken(page)
  })

  it('trigger="custom" with hidelogin moves on when the host calls checkAuth()', async () => {
    const page = await customLoginDialog()

    await setProvider(page, { answer: HOST_TOKEN })
    expect(await call<boolean>(page, 'checkAuth')).toBe(true)

    await expectPrintOptionsWithHostToken(page)
  })

  it.each([
    ['the 30-minute renewal brings', 'renewal'],
    ['the host sets a provider that has', 'new provider'],
    ['the host calls checkAuth() and the provider has', 'checkAuth'],
  ])(
    'trigger="custom" with hidelogin stays on the login dialog when %s a token the API rejects',
    async (_, how) => {
      const page = await customLoginDialog()
      const successes = await page.spyOnEvent('authSuccess')

      // Say the host hands over a cached token that has just expired.
      if (how === 'new provider') {
        await page.$eval(
          'ezp-printing',
          (el: any, token) => (el.tokenProvider = () => Promise.resolve(token)),
          REJECTED,
        )
      } else {
        await setProvider(page, { answer: REJECTED })
        if (how === 'renewal') expect(await fireTokenRenewal(page)).toBe(1)
        else expect(await call<boolean>(page, 'checkAuth')).toBe(false)
      }
      await pause(500)
      await allAnswered(page)
      await pause(500)

      expect(await shownNow(page)).toBe('dialog:login')
      expect(await getCalls(page, 'GetPrinter')).toEqual([])
      expect(successes).toHaveReceivedEventTimes(0)
      expect(await getAuthState(page)).toEqual({ isAuthorized: false, accessToken: '' })
      // Still usable: its button opens the sign-in pop-up.
      await click(page, DIALOG_ACTION)
      expect((await getPopup(page)).opens).toBe(1)
    },
  )

  it('closes the sign-in pop-up it opened, and a code from it afterwards changes nothing', async () => {
    const page = await customLoginDialog()
    const successes = await page.spyOnEvent('authSuccess')
    await click(page, DIALOG_ACTION)
    expect((await getPopup(page)).opens).toBe(1)

    await setProvider(page, { answer: HOST_TOKEN })
    expect(await fireTokenRenewal(page)).toBe(1)

    await expectPrintOptionsWithHostToken(page, 1)
    expect((await getPopup(page)).closes).toBe(1)

    // The user finished signing in there all the same.
    await postAuthCode(page)
    await pause(500)
    await allAnswered(page)
    expect(await getCalls(page, 'AccessToken')).toEqual([])
    expect(await getCalls(page, 'GetPrinter')).toHaveLength(1)
    expect(successes).toHaveReceivedEventTimes(1)
  })

  it('keeps the host’s token when a code exchange that was under way lands after it', async () => {
    const page = await customLoginDialog()
    const successes = await page.spyOnEvent('authSuccess')
    await click(page, DIALOG_ACTION)
    expect((await getPopup(page)).opens).toBe(1)

    /** The code exchange, as the fake backend has it: not sent, sent, or answered. */
    const exchange = (): Promise<'none' | 'sent' | 'answered'> =>
      page.evaluate(() => {
        const calls = (window as any).__ezpMock.calls as Array<{ route: string; done: boolean }>
        const made = calls.find((entry) => entry.route === 'AccessToken')
        return made ? (made.done ? 'answered' : 'sent') : 'none'
      })
    const exchangeReaches = async (wanted: 'sent' | 'answered'): Promise<void> => {
      const order = ['none', 'sent', 'answered']
      const deadline = Date.now() + 10000
      while (order.indexOf(await exchange()) < order.indexOf(wanted) && Date.now() < deadline) {
        await pause(50)
      }
    }

    // The user finishes signing in in the pop-up, and the token endpoint is slow.
    await updateBackend(page, { delay: 3000 })
    await postAuthCode(page)
    await exchangeReaches('sent')
    expect(await exchange()).toBe('sent')
    await updateBackend(page, { delay: 0 })

    // Meanwhile the host signs its user in and tells the widget.
    await setProvider(page, { answer: HOST_TOKEN })
    expect(await call<boolean>(page, 'checkAuth')).toBe(true)
    await waitForPrintOptions(page)
    expect(await getAuthState(page)).toEqual({ isAuthorized: true, accessToken: HOST_TOKEN })
    // Still out, so what follows is the late landing.
    expect(await exchange()).toBe('sent')

    await exchangeReaches('answered')
    expect(await exchange()).toBe('answered')
    await pause(1000)
    await allAnswered(page)

    // The host's token stays, and the print options are not loaded again for another account.
    const printers = await getCalls(page, 'GetPrinter')
    expect({
      state: await getAuthState(page),
      printers: printers.map((made) => made.headers.authorization),
    }).toEqual({
      state: { isAuthorized: true, accessToken: HOST_TOKEN },
      printers: [`Bearer ${HOST_TOKEN}`],
    })
    expect(successes).toHaveReceivedEventTimes(1)
    // The code is spent: the session it gave stays as the fallback, and no sign-in hint is stored.
    expect(await getStorage(page, 'refreshToken')).toMatch(/^refresh-token-\d+$/)
    expect(await getStorage(page, 'isAuthorized')).toBeNull()
  })

  it('trigger="file" with hidelogin moves on from the sign-in status with the pop-up open', async () => {
    // No provider when "Continue" is pressed: the pop-up opens straight away.
    const page = await openPrinting({
      hostTokens: [HOST_TOKEN],
      printers: [PRINTERS[0]],
      attrs: { hidelogin: true },
    })
    await continueWith(page)
    await page.waitForFunction(() => (window as any).__ezpMock.popupOpens > 0)
    await page.waitForChanges()
    expect(await shownNow(page)).toBe('status')

    await page.$eval(
      'ezp-printing',
      (el: any, token) => (el.tokenProvider = () => Promise.resolve(token)),
      HOST_TOKEN,
    )

    await expectPrintOptionsWithHostToken(page, 1)
    expect((await getPopup(page)).closes).toBe(1)
  })

  it('trigger="file" with hidelogin moves on from the dialog that asks for a click', async () => {
    const page = await openPrinting({
      hostTokens: [HOST_TOKEN],
      tokenProvider: { answer: null },
      printers: [PRINTERS[0]],
      attrs: { hidelogin: true },
    })
    // The flow has to wait for the provider, so the dialog asks for a click.
    await setProvider(page, { hold: true })
    const asked = await providerCalls(page)
    await continueWith(page)
    await waitForProviderCall(page, asked + 1)
    await setProvider(page, { hold: false })
    await releaseProvider(page)
    await waitForInstance(page, 'ezp-dialog', 'login')

    await setProvider(page, { answer: HOST_TOKEN })
    expect(await fireTokenRenewal(page)).toBe(1)

    await expectPrintOptionsWithHostToken(page)
  })

  it('stays on the dialog while a code from the host is still to be exchanged', async () => {
    const page = await openPrinting({
      hostTokens: [HOST_TOKEN],
      tokenProvider: { answer: null },
      printers: [PRINTERS[0]],
      failing: ['AccessToken'],
      attrs: { trigger: 'custom', hidelogin: true, code: 'valid-code', ...byUrl },
    })
    await call(page, 'open')
    await waitForCall(page, 'AccessToken')
    await waitForInstance(page, 'ezp-dialog', 'login')

    // The code may be for another account than the host's: it still decides.
    await setProvider(page, { answer: HOST_TOKEN })
    expect(await fireTokenRenewal(page)).toBe(1)
    await allAnswered(page)
    await pause(500)

    expect(await shownNow(page)).toBe('dialog:login')
    expect(await getCalls(page, 'GetPrinter')).toEqual([])
  })

  it.each([
    ['without a provider', false],
    ['with a provider', true],
  ])(
    'trigger="custom" leaves a signed-in user on the dialog when checkAuth() accepts the same session again, %s',
    async (_, withProvider) => {
      const page = await openPrinting({
        signedIn: !withProvider,
        hostTokens: withProvider ? [HOST_TOKEN] : [],
        tokenProvider: withProvider ? { answer: HOST_TOKEN } : undefined,
        printers: [PRINTERS[0]],
        attrs: { trigger: 'custom', ...byUrl },
      })
      await allAnswered(page)
      await call(page, 'open')
      await waitForInstance(page, 'ezp-dialog', 'login')
      await allAnswered(page)
      const successes = await page.spyOnEvent('authSuccess')

      // Nothing turned up: the session was there when the dialog came up.
      expect(await call<boolean>(page, 'checkAuth')).toBe(true)
      await pause(500)
      await allAnswered(page)

      expect(await shownNow(page)).toBe('dialog:login')
      expect(successes).toHaveReceivedEventTimes(0)
      expect(await getCalls(page, 'GetPrinter')).toEqual([])
      // Its button goes straight on, without the pop-up.
      await click(page, DIALOG_ACTION)
      await waitForPrintOptions(page)
      expect((await getPopup(page)).opens).toBe(0)
      expect(successes).toHaveReceivedEventTimes(1)
    },
  )
})

describe('ezp-printing moved to another parent (e2e)', () => {
  afterAll(removeFiles)

  /** Signed in through the provider, with one 30-minute renewal running. */
  async function signedInThroughProvider(attrs: Record<string, string | boolean> = {}) {
    const page = await openPrinting({
      hostTokens: [HOST_TOKEN],
      tokenProvider: { answer: HOST_TOKEN },
      printers: [PRINTERS[0]],
      attrs: { hidelogin: true, ...attrs },
    })
    await allAnswered(page)
    expect(await getAuthState(page)).toEqual({ isAuthorized: true, accessToken: HOST_TOKEN })
    expect(await liveTokenRenewals(page)).toBe(1)
    return page
  }

  /** The requests made with a bearer token since `from`, as `<route> <authorization>`. */
  const requestsSince = async (page: E2EPage, from: number): Promise<string[]> =>
    (await getCalls(page))
      .slice(from)
      .filter((made) => !['AccessToken', 'Revoke', 'BlobUpload'].includes(made.route))
      .map((made) => `${made.route} ${made.headers.authorization}`)

  it('stays signed in through the move, and checks the session again', async () => {
    const page = await signedInThroughProvider({ trigger: 'custom', ...byUrl })
    await setProvider(page, { hold: true })
    const asked = await providerCalls(page)
    const sent = (await getCalls(page)).length

    await moveWidget(page)

    expect(await getAuthState(page)).toEqual({ isAuthorized: true, accessToken: HOST_TOKEN })
    await waitForProviderCall(page, asked + 1)
    await setProvider(page, { hold: false })
    await releaseProvider(page)
    await allAnswered(page)
    expect(await requestsSince(page, sent)).toEqual([`GetConfiguration Bearer ${HOST_TOKEN}`])
    expect(await getAuthState(page)).toEqual({ isAuthorized: true, accessToken: HOST_TOKEN })
  })

  it('keeps asking the provider every 30 minutes after the move', async () => {
    const page = await signedInThroughProvider({ trigger: 'custom', ...byUrl })

    await moveWidget(page)
    await allAnswered(page)

    expect(await liveTokenRenewals(page)).toBe(1)
    const asked = await providerCalls(page)
    expect(await fireTokenRenewal(page)).toBe(1)
    await waitForProviderCall(page, asked + 1)
  })

  it('checks the session again when it is taken off the page and put back later', async () => {
    const page = await signedInThroughProvider({ trigger: 'custom', ...byUrl })

    await page.evaluate(() => {
      const element = document.querySelector('ezp-printing')!
      ;(window as any).__ezpDetached = element
      element.remove()
    })
    // Off the page, the provider and its token are gone.
    expect(await getAuthState(page)).toEqual({ isAuthorized: false, accessToken: '' })
    expect(await liveTokenRenewals(page)).toBe(0)

    await page.evaluate(() => document.body.appendChild((window as any).__ezpDetached))
    await page.waitForChanges()
    await allAnswered(page)

    expect(await getAuthState(page)).toEqual({ isAuthorized: true, accessToken: HOST_TOKEN })
    expect(await liveTokenRenewals(page)).toBe(1)
  })

  it.each([
    ['moved in one go', false],
    ['taken off the page and put back later', true],
  ])(
    'still prints when %s while the print options are open, with a provider slow to answer',
    async (_, putBackLater) => {
      const page = await signedInThroughProvider()
      await continueWith(page)
      await waitForPrintOptions(page)
      await allAnswered(page)
      const sent = (await getCalls(page)).length

      await setProvider(page, { hold: true })
      if (putBackLater) {
        await page.evaluate(() => {
          const element = document.querySelector('ezp-printing')!
          element.remove()
          setTimeout(() => document.body.appendChild(element), 300)
        })
        await pause(300)
      } else {
        await moveWidget(page)
      }
      // The host takes 1.5 s to answer, say for a silent refresh.
      await pause(1500)
      await setProvider(page, { hold: false })
      await releaseProvider(page)
      await allAnswered(page)

      await waitForPrintOptions(page)
      await click(page, `${OPTIONS} >>> #print`)
      await waitForInstance(page, 'ezp-status', 'print-success', 15000)
      const requests = await requestsSince(page, sent)
      requests.forEach((made) => expect(made).toMatch(new RegExp(` Bearer ${HOST_TOKEN}$`)))
    },
  )

  it('keeps refreshing a session of its own every 30 minutes after the move, without a provider', async () => {
    const page = await openPrinting({
      signedIn: true,
      printers: [PRINTERS[0]],
      attrs: { trigger: 'custom', hidelogin: true, ...byUrl },
    })
    await allAnswered(page)
    expect(await liveTokenRenewals(page)).toBe(1)

    await moveWidget(page)
    await allAnswered(page)

    expect(await liveTokenRenewals(page)).toBe(1)
    const grants = (await getCalls(page, 'AccessToken')).length
    expect(await fireTokenRenewal(page)).toBe(1)
    await waitForCall(page, 'AccessToken', grants + 1)
  })

  it('sends no session check when it is moved without a provider', async () => {
    const page = await openPrinting({
      signedIn: true,
      printers: [PRINTERS[0]],
      attrs: { trigger: 'custom', hidelogin: true, ...byUrl },
    })
    await allAnswered(page)
    const sent = (await getCalls(page)).length

    await moveWidget(page)
    await pause(500)
    await allAnswered(page)

    // A move drops nothing without a provider, so there is nothing to check.
    expect(await requestsSince(page, sent)).toEqual([])
    expect((await getAuthState(page)).isAuthorized).toBe(true)
  })
})

describe('ezp-printing leaves the sign-in step once (e2e)', () => {
  afterAll(removeFiles)

  const DIALOG_CLOSE = `${AUTH} >>> ezp-dialog >>> #header ezp-icon-button`
  const STATUS_CANCEL = `${AUTH} >>> ezp-status >>> ezp-text-button`

  it('moves on once when the sign-in completes through the pop-up’s code', async () => {
    const page = await openPrinting({
      tokenProvider: { answer: null },
      printers: [PRINTERS[0]],
      attrs: { trigger: 'custom', hidelogin: true, ...byUrl },
    })
    await call(page, 'open')
    await waitForInstance(page, 'ezp-dialog', 'login')
    const successes = await page.spyOnEvent('authSuccess')
    await click(page, DIALOG_ACTION)
    expect((await getPopup(page)).opens).toBe(1)

    // The exchange signs the widget in, which is also a session turning up.
    await postAuthCode(page)
    await waitForPrintOptions(page)
    await allAnswered(page)
    await pause(500)

    expect(successes).toHaveReceivedEventTimes(1)
    expect(await getCalls(page, 'GetPrinter')).toHaveLength(1)
  })

  it('stays closed when a session turns up after the login dialog was closed', async () => {
    const page = await openPrinting({
      hostTokens: [HOST_TOKEN],
      tokenProvider: { answer: null },
      printers: [PRINTERS[0]],
      attrs: { trigger: 'custom', hidelogin: true, ...byUrl },
    })
    await call(page, 'open')
    await waitForInstance(page, 'ezp-dialog', 'login')
    const successes = await page.spyOnEvent('authSuccess')

    // The host's user signs in there just as the user closes the dialog: the
    // check the end of the flow starts gets the host's token, before the
    // sign-in step has left the page. The renewal comes later.
    await setProvider(page, { answer: HOST_TOKEN })
    await click(page, DIALOG_CLOSE)
    expect(await fireTokenRenewal(page)).toBe(1)
    await allAnswered(page)
    await pause(500)

    expect(await page.find(AUTH)).toBeNull()
    expect(await page.find(OPTIONS)).toBeNull()
    expect(successes).toHaveReceivedEventTimes(0)
    expect(await getCalls(page, 'GetPrinter')).toEqual([])
  })

  it('stays closed when a session turns up after Cancel on the sign-in status', async () => {
    const page = await openPrinting({
      hostTokens: [HOST_TOKEN],
      tokenProvider: { answer: null },
      printers: [PRINTERS[0]],
      attrs: { hidelogin: true },
    })
    // No provider at "Continue", so the pop-up opens under the sign-in status.
    await page.$eval('ezp-printing', (el: any) => (el.tokenProvider = undefined))
    await continueWith(page)
    await page.waitForFunction(() => (window as any).__ezpMock.popupOpens > 0)
    await page.waitForChanges()
    expect(await shownNow(page)).toBe('status')

    // The host sets a provider that has no token yet: still the status.
    const asked = await providerCalls(page)
    await page.$eval(
      'ezp-printing',
      (el: any) => (el.tokenProvider = (window as any).__ezpHost.provider),
    )
    await waitForProviderCall(page, asked + 1)
    await allAnswered(page)
    expect(await shownNow(page)).toBe('status')
    const successes = await page.spyOnEvent('authSuccess')

    // As in the test above, the host's user signs in just as the user cancels,
    // and the host then assigns a new provider as well.
    await setProvider(page, { answer: HOST_TOKEN })
    await click(page, STATUS_CANCEL)
    await page.$eval(
      'ezp-printing',
      (el: any, token) => (el.tokenProvider = () => Promise.resolve(token)),
      HOST_TOKEN,
    )
    await allAnswered(page)
    await pause(500)

    expect(await page.find(AUTH)).toBeNull()
    expect(await page.find(OPTIONS)).toBeNull()
    expect(successes).toHaveReceivedEventTimes(0)
    expect(await getCalls(page, 'GetPrinter')).toEqual([])
  })
})

describe('ezp-printing with a stored sign-in hint, without a token provider (e2e)', () => {
  afterAll(removeFiles)

  /** How long the fake holds back every answer after the reload. */
  const HELD_BACK_MS = 4000
  /** These tests wait for held-back answers, so they take longer than most. */
  const SLOW_TEST_MS = 60000

  /** The setups, and what their sign-in step shows: the login dialog, or the sign-in status with the pop-up open. */
  const SETUPS: Array<[string, Record<string, string | boolean>, string]> = [
    ['trigger="custom"', { trigger: 'custom' }, 'dialog:login'],
    ['trigger="button" with hidelogin', { trigger: 'button', hidelogin: true }, 'status'],
  ]

  /**
   * A returning user reloads the page. `localStorage` still says they were
   * signed in, from their last visit, and holds a refresh token: one the
   * backend accepts, or one it no longer does (expired, or signed out
   * elsewhere). Every answer is held back, and the flow is opened while the
   * start-up refresh is still out, or, with `afterRefresh`, once the refresh
   * is back and while the session check is still out.
   */
  async function reloadAndOpen(
    attrs: Record<string, string | boolean>,
    refreshToken: 'accepted' | 'rejected',
    afterRefresh = false,
  ): Promise<{ page: E2EPage; successes: EventSpy }> {
    const page = await openPrinting({
      signedIn: refreshToken === 'accepted',
      printers: [PRINTERS[0]],
      attrs: { ...attrs, ...byUrl },
    })
    await allAnswered(page)
    if (refreshToken === 'rejected') {
      await page.evaluate(() => {
        localStorage.setItem('refreshToken', 'expired-refresh-token')
        localStorage.setItem('isAuthorized', 'true')
      })
    }
    expect(await getStorage(page, 'isAuthorized')).toBe('true')

    await page.evaluateOnNewDocument((delay: number) => {
      if (window.top === window) (window as any).__ezpMock.options.delay = delay
    }, HELD_BACK_MS)
    await (page as any).reload()
    await page.waitForFunction(
      () => (document.querySelector('ezp-printing') as any)?.classList.contains('hydrated'),
      { timeout: 30000 },
    )
    const successes = await page.spyOnEvent('authSuccess')
    if (afterRefresh) {
      await page.waitForFunction(
        () => {
          const calls = (window as any).__ezpMock.calls as Array<{ route: string; done: boolean }>
          return (
            calls.some((made) => made.route === 'AccessToken' && made.done) &&
            calls.some((made) => made.route === 'GetConfiguration' && !made.done)
          )
        },
        { timeout: 30000 },
      )
    }
    await call(page, 'open')

    // What these tests are about: the flow starts before the refresh is back,
    // or after it and before the session check is.
    const grants = await getCalls(page, 'AccessToken')
    expect(grants.map((made) => made.done)).toEqual([afterRefresh])
    if (afterRefresh) {
      const checks = await getCalls(page, 'GetConfiguration')
      expect(checks.map((made) => made.done)).toEqual([false])
    }
    return { page, successes }
  }

  it.each(SETUPS)(
    '%s stays on the sign-in step when the stored refresh token is no longer accepted',
    async (_, attrs, step) => {
      const { page, successes } = await reloadAndOpen(attrs, 'rejected')
      expect(await shownWithin(page, step, 10000)).toBe(step)

      // The refresh is turned down, then the session check.
      await waitForCall(page, 'AccessToken')
      await waitForCall(page, 'GetConfiguration')
      await pause(500)
      await allAnswered(page)

      expect(await shownNow(page)).toBe(step)
      expect(await getCalls(page, 'GetPrinter')).toEqual([])
      expect(successes).toHaveReceivedEventTimes(0)
      expect(await getAuthState(page)).toEqual({ isAuthorized: false, accessToken: '' })
      expect(await getStorage(page, 'isAuthorized')).toBe('false')
      // The pop-up the user is signing in with stays open, or the dialog's
      // button opens it.
      if (step === 'status') {
        expect(await getPopup(page)).toMatchObject({ opens: 1, closes: 0 })
      } else {
        await click(page, DIALOG_ACTION)
        expect(await getPopup(page)).toMatchObject({ opens: 1, closes: 0 })
      }
    },
    SLOW_TEST_MS,
  )

  it.each(SETUPS)(
    '%s moves on once the session check has accepted the stored session, not before',
    async (_, attrs, step) => {
      const { page, successes } = await reloadAndOpen(attrs, 'accepted')
      expect(await shownWithin(page, step, 10000)).toBe(step)

      // The refresh is through, and the session check is still out.
      await waitForCall(page, 'AccessToken')
      await page.waitForFunction(
        () => (window as any).__ezpMock.calls.some((c: any) => c.route === 'GetConfiguration'),
        { timeout: 10000 },
      )
      await pause(500)
      expect(await shownNow(page)).toBe(step)
      expect(successes).toHaveReceivedEventTimes(0)
      expect((await getPopup(page)).closes).toBe(0)
      const [check] = await getCalls(page, 'GetConfiguration')
      expect(check.done).toBe(false)

      // Answers come at once from here on; the check is still held back.
      await updateBackend(page, { delay: 0 })
      await waitForPrintOptions(page)
      await allAnswered(page)
      await pause(500)

      expect(successes).toHaveReceivedEventTimes(1)
      const { accessToken } = await getAuthState(page)
      expect(accessToken).toMatch(/^access-token-\d+$/)
      const printers = await getCalls(page, 'GetPrinter')
      expect(printers.length).toBeGreaterThan(0)
      printers.forEach((made) => expect(made.headers.authorization).toBe(`Bearer ${accessToken}`))
      // The pop-up has nothing left to do: it is closed.
      expect((await getPopup(page)).closes).toBe(step === 'status' ? 1 : 0)
    },
    SLOW_TEST_MS,
  )

  // Opened after the refresh is back, while the check is out, `isAuthorized`
  // already holds the stored hint. `button` and `file` go on with it, as they
  // do without this change; these tests are about `custom`.
  it(
    'trigger="custom" with hidelogin stays on the sign-in step when opened after the stored refresh token was turned down',
    async () => {
      const { page, successes } = await reloadAndOpen(
        { trigger: 'custom', hidelogin: true },
        'rejected',
        true,
      )
      await allAnswered(page)
      await pause(500)

      expect(await shownNow(page)).toBe('dialog:login')
      expect(await getCalls(page, 'GetPrinter')).toEqual([])
      expect(successes).toHaveReceivedEventTimes(0)
      expect(await getAuthState(page)).toEqual({ isAuthorized: false, accessToken: '' })
      expect((await getPopup(page)).opens).toBe(0)
    },
    SLOW_TEST_MS,
  )

  it(
    'trigger="custom" with hidelogin goes on with the stored session when opened after its refresh is back',
    async () => {
      const { page, successes } = await reloadAndOpen(
        { trigger: 'custom', hidelogin: true },
        'accepted',
        true,
      )
      await updateBackend(page, { delay: 0 })
      await waitForPrintOptions(page)
      await allAnswered(page)
      await pause(500)

      expect(successes).toHaveReceivedEventTimes(1)
      expect((await getPopup(page)).opens).toBe(0)
      const { accessToken } = await getAuthState(page)
      expect(accessToken).toMatch(/^access-token-\d+$/)
      const printers = await getCalls(page, 'GetPrinter')
      expect(printers.length).toBeGreaterThan(0)
      printers.forEach((made) => expect(made.headers.authorization).toBe(`Bearer ${accessToken}`))
    },
    SLOW_TEST_MS,
  )
})
