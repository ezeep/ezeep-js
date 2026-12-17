import { E2EPage } from '@stencil/core/testing'
import {
  chooseFiles,
  click,
  formBody,
  getCalls,
  getPopup,
  getStorage,
  goToPrintOptions,
  openPrinting,
  removeFiles,
  textOf,
  waitFor,
  waitForCall,
} from '../../testing/mock-backend'

/**
 * End-to-end (real headless browser, faked network): the user menu of the
 * print options — account links, theme, appearance and logout.
 */

const OPTIONS = 'ezp-printing >>> ezp-printer-selection'
const MENU = `${OPTIONS} >>> ezp-user-menu`
const UPLOAD = 'ezp-printing >>> ezp-upload'

const isOpen = (page: E2EPage) => page.$eval(MENU, (el) => el.classList.contains('is-open'))

const hostClasses = (page: E2EPage) =>
  page.$eval('ezp-printing', (el) =>
    Array.from(el.classList)
      .filter((name) => name !== 'hydrated')
      .sort(),
  )

async function openMenu(options: Parameters<typeof openPrinting>[0] = {}): Promise<E2EPage> {
  const page = await openPrinting({ signedIn: true, ...options })
  await goToPrintOptions(page)
  await click(page, `${OPTIONS} >>> #toggle-menu`)
  await page.waitForFunction(
    (menu: Element) => getComputedStyle(menu).opacity === '1',
    {},
    (await page.$(MENU))!,
  )
  return page
}

describe('ezp-user-menu (e2e)', () => {
  afterAll(removeFiles)

  it('opens from the header and greets the signed-in user by name', async () => {
    const page = await openMenu()

    expect(await isOpen(page)).toBe(true)
    expect(await textOf(page, `${MENU} >>> #name`)).toBe('Erika Mustermann')
  })

  it('while closed, never intercepts clicks meant for the card underneath', async () => {
    const page = await openPrinting({ signedIn: true })
    await goToPrintOptions(page)
    const pointerEvents = () => page.$eval(MENU, (el) => getComputedStyle(el).pointerEvents)

    // Checked the moment the card appears: the closed menu is still fading
    // out then (invisible, but laid over the header and the printer select).
    expect(await pointerEvents()).toBe('none')

    // So the header's close button works straight away.
    await click(page, `${OPTIONS} >>> #close`)
    expect(await page.find(OPTIONS)).toBeNull()
  })

  it('takes clicks while open', async () => {
    const page = await openMenu()

    expect(await page.$eval(MENU, (el) => getComputedStyle(el).pointerEvents)).toBe('auto')
  })

  it('closes with its close button', async () => {
    const page = await openMenu()

    await click(page, `${MENU} >>> #close`)

    expect(await isOpen(page)).toBe(false)
  })

  it('links to the account and support pages in a new, isolated tab', async () => {
    const page = await openMenu()

    const links = await page.$$eval(`${MENU} >>> a.link[href]`, (anchors) =>
      anchors.map((a) => [a.getAttribute('href'), a.getAttribute('target'), a.getAttribute('rel')]),
    )

    expect(links).toEqual([
      ['https://app.ezeep.com', '_blank', 'noopener noreferrer'],
      ['https://support.ezeep.com', '_blank', 'noopener noreferrer'],
    ])
  })

  it('switches the colour theme of the whole component', async () => {
    const page = await openMenu({ attrs: { theme: 'cyan', appearance: 'light' } })
    expect(await hostClasses(page)).toEqual(['cyan', 'light'])

    await click(page, `${MENU} >>> .swatch--violet`)

    expect(await hostClasses(page)).toEqual(['light', 'violet'])
    const selected = await page.$eval(`${MENU} >>> .swatch.selected`, (el) => el.className)
    expect(selected).toContain('swatch--violet')
  })

  it('switches between light and dark appearance', async () => {
    const page = await openMenu({ attrs: { appearance: 'light' } })

    // Tabs are: System, Light, Dark.
    await click(page, `${MENU} >>> #tabs .tab:nth-child(3)`)
    expect(await hostClasses(page)).toContain('dark')

    await click(page, `${MENU} >>> #tabs .tab:nth-child(2)`)
    expect(await hostClasses(page)).toContain('light')
    expect(await hostClasses(page)).not.toContain('dark')
  })

  it('logs out: revokes the token, clears the session and ends the flow', async () => {
    const page = await openMenu()
    const finished = await page.spyOnEvent('printFinished')

    await click(page, `${MENU} >>> #logout`)
    await waitForCall(page, 'Revoke')

    const [revoke] = await getCalls(page, 'Revoke')
    expect(formBody(revoke)).toEqual({ token: 'refresh-token-1' })
    expect(await getStorage(page, 'refreshToken')).toBeNull()
    expect(await getStorage(page, 'isAuthorized')).not.toBe('true')

    expect(await page.find(OPTIONS)).toBeNull()
    expect(await page.find(`${UPLOAD} >>> #dropzone`)).not.toBeNull()
    expect(finished).toHaveReceivedEventTimes(1)
  })

  it('keeps the last printer and its settings through a logout', async () => {
    const printer = { id: 'printer-1', name: 'Office Laser', location: '', is_queue: false }
    const settings = { 'printer-1': { color: false, paper: 'Letter', paperid: 1 } }
    const page = await openMenu({
      storage: { printer: JSON.stringify(printer), printerSettings: JSON.stringify(settings) },
    })

    await click(page, `${MENU} >>> #logout`)
    await waitForCall(page, 'Revoke')

    // They belong to the browser profile, not to the session.
    expect(JSON.parse((await getStorage(page, 'printer'))!).id).toBe('printer-1')
    expect(JSON.parse((await getStorage(page, 'printerSettings'))!)).toEqual(settings)
  })

  it('requires a fresh sign-in after logging out', async () => {
    const page = await openMenu()
    await click(page, `${MENU} >>> #logout`)
    await waitForCall(page, 'Revoke')

    await goToSignIn(page)

    // Signed out: "Sign in" now opens the popup instead of skipping ahead.
    expect((await getPopup(page)).opens).toBe(1)
    expect(await page.find(OPTIONS)).toBeNull()
  })

  describe('with the keyboard', () => {
    /** Where focus is, through every shadow root. */
    const focusPath = (page: E2EPage): Promise<string> =>
      page.evaluate(() => {
        const path: string[] = []
        let el: any = document.activeElement
        while (el) {
          // Hosts by id only: their classes (`hydrated`, `is-open`) come and go.
          const ownClass = !el.shadowRoot && el.className ? `.${el.className.split(' ')[0]}` : ''
          const name = el.id ? `#${el.id}` : ownClass
          path.push(el.tagName.toLowerCase() + name)
          el = el.shadowRoot?.activeElement
        }
        return path.join(' > ')
      })

    /** Press Tab until focus is on a control whose path contains `target`. */
    async function tabTo(page: E2EPage, target: string, limit = 40): Promise<string[]> {
      const stops: string[] = []
      for (let i = 0; i < limit; i++) {
        await page.keyboard.press('Tab')
        const path = await focusPath(page)
        stops.push(path)
        if (path.includes(target)) return stops
      }
      throw new Error(`Tab never reached "${target}". Stops:\n${stops.join('\n')}`)
    }

    /** Open the menu from its toggle with the keyboard alone. */
    async function openMenuWithKeyboard(): Promise<E2EPage> {
      const page = await openPrinting({ signedIn: true })
      await goToPrintOptions(page)
      await tabTo(page, 'ezp-icon-button#toggle-menu')
      await page.keyboard.press('Enter')
      await page.waitForFunction(
        (menu: Element) => getComputedStyle(menu).opacity === '1',
        {},
        (await page.$(MENU))!,
      )
      return page
    }

    it('while closed, nothing in the menu is a Tab stop', async () => {
      const page = await openPrinting({ signedIn: true })
      await goToPrintOptions(page)
      // The menu mounts with its closing transition; let that finish.
      await page.waitForFunction(
        (menu: Element) => getComputedStyle(menu).visibility === 'hidden',
        {},
        (await page.$(MENU))!,
      )

      // Round every control of the print options, and on into a second lap.
      const stops = await tabTo(page, 'ezp-text-button#cancel')
      stops.push(...(await tabTo(page, 'ezp-text-button#cancel')))

      expect(stops.filter((stop) => stop.includes('ezp-user-menu'))).toEqual([])
    })

    it('looks like the links above it, though "Log out" is a button', async () => {
      const page = await openMenuWithKeyboard()

      const looks = await page.$eval(MENU, (menu) => {
        const look = (el: Element) => {
          const style = getComputedStyle(el)
          const rect = el.getBoundingClientRect()
          return {
            left: rect.left,
            width: rect.width,
            height: rect.height,
            background: style.backgroundColor,
            border: style.borderTopWidth,
            font: style.fontFamily,
            // Where the label starts inside the row.
            label: el.querySelector('ezp-label')!.getBoundingClientRect().left - rect.left,
          }
        }
        const root = menu.shadowRoot!
        return {
          link: look(root.querySelector('a.link')!),
          logout: look(root.querySelector('#logout')!),
        }
      })

      expect(looks.logout).toEqual(looks.link)
    })

    it('opens from its toggle, and its close button is reached and pressed', async () => {
      const page = await openMenuWithKeyboard()

      await tabTo(page, 'ezp-user-menu > ezp-icon-button#close')
      await page.keyboard.press('Enter')
      await page.waitForChanges()

      expect(await isOpen(page)).toBe(false)
    })

    it('reaches the account links, the themes and the appearances', async () => {
      const page = await openMenuWithKeyboard()

      const stops = await tabTo(page, 'ezp-user-menu > button.tab')
      const inMenu = stops
        .filter((stop) => stop.includes('ezp-user-menu'))
        .map((stop) => stop.split('ezp-user-menu > ')[1])

      expect(inMenu.filter((stop) => stop.startsWith('a.link'))).toHaveLength(2)
      expect(inMenu.some((stop) => stop.startsWith('button.swatch'))).toBe(true)
    })

    it('switches the theme with a key press', async () => {
      const page = await openMenuWithKeyboard()
      expect(await hostClasses(page)).toContain('cyan')

      // The first swatch is pink.
      await tabTo(page, 'ezp-user-menu > button.swatch')
      await page.keyboard.press('Space')
      await page.waitForChanges()

      expect(await hostClasses(page)).toContain('pink')
      expect(await hostClasses(page)).not.toContain('cyan')
    })

    it('logs out', async () => {
      const page = await openMenuWithKeyboard()
      const loggedOut = await page.spyOnEvent('logoutEmitter')

      await tabTo(page, 'ezp-user-menu > button#logout')
      await page.keyboard.press('Enter')
      await waitForCall(page, 'Revoke')

      // Back on the upload card, signed out.
      await waitFor(page, `${UPLOAD} >>> #dropzone`)
      expect(loggedOut).toHaveReceivedEventTimes(1)
      expect(await getStorage(page, 'refreshToken')).toBeNull()
      expect(await page.find(OPTIONS)).toBeNull()
    })
  })
})

/** Pick a file again and press through to the sign-in dialog's action. */
async function goToSignIn(page: E2EPage): Promise<void> {
  await chooseFiles(page, 'again.pdf')
  await click(page, `${UPLOAD} >>> #continue`)
  await click(page, 'ezp-printing >>> ezp-auth >>> ezp-dialog >>> #footer ezp-text-button')
}
