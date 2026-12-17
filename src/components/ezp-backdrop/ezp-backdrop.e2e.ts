import { newE2EPage, E2EPage } from '@stencil/core/testing'

/**
 * End-to-end (real headless browser): the backdrop behind the select list and
 * the user menu. Its events hang on real CSS animations, which jsdom has not.
 */

/** `ezp-printing` normally provides these. */
const tokens = (fade: string) =>
  `--ezp-duration-3: ${fade}; --ezp-easing-out-quart: ease-out; --ezp-core-backdrop: rgb(0 0 0 / 50%)`

async function openBackdrop(fade = '150ms'): Promise<E2EPage> {
  const page = await newE2EPage()
  await page.setContent(
    `<div id="surface" style="position: relative; width: 300px; height: 200px; ${tokens(fade)}">
       <button id="under">Under</button>
       <ezp-backdrop></ezp-backdrop>
     </div>`,
  )
  return page
}

const opacity = (page: E2EPage) => page.$eval('ezp-backdrop', (el) => getComputedStyle(el).opacity)

const waitForOpacity = (page: E2EPage, value: string) =>
  page.waitForFunction(
    (expected: string) =>
      getComputedStyle(document.querySelector('ezp-backdrop')!).opacity === expected,
    { timeout: 5000 },
    value,
  )

describe('ezp-backdrop (e2e)', () => {
  it('fades in over the whole of the surface it is placed in', async () => {
    const page = await openBackdrop()

    await waitForOpacity(page, '1')
    const rects = await page.evaluate(() => {
      const box = (selector: string) => {
        const rect = document.querySelector(selector)!.getBoundingClientRect()
        return [rect.left, rect.top, rect.width, rect.height]
      }
      return { backdrop: box('ezp-backdrop'), surface: box('#surface') }
    })
    expect(rects.backdrop).toEqual(rects.surface)
  })

  it('takes the clicks meant for what it covers', async () => {
    const page = await openBackdrop()
    await page.evaluate(() => {
      ;(window as any).underClicks = 0
      document
        .querySelector('#under')!
        .addEventListener('click', () => (window as any).underClicks++)
    })
    await waitForOpacity(page, '1')

    const under = (await page.$('#under'))!
    const box = (await under.boundingBox())!
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)

    expect(await page.evaluate(() => (window as any).underClicks)).toBe(0)
  })

  it('does not announce the end of a hide when it has only faded in', async () => {
    const page = await openBackdrop()
    const hideEnd = await page.spyOnEvent('backdropHideEnd')

    await waitForOpacity(page, '1')
    await page.waitForChanges()

    expect(hideEnd).toHaveReceivedEventTimes(0)
  })

  it('hides on click: announces the start at once and the end when it has faded out', async () => {
    // A slow fade, so that "still fading" can be looked at.
    const page = await openBackdrop('1500ms')
    await waitForOpacity(page, '1')
    const hideStart = await page.spyOnEvent('backdropHideStart')
    const hideEnd = await page.spyOnEvent('backdropHideEnd')

    await page.mouse.click(150, 150)
    await page.waitForChanges()

    expect(hideStart).toHaveReceivedEventTimes(1)
    expect(await page.$eval('ezp-backdrop', (el: any) => el.visible)).toBe(false)
    // Still fading.
    expect(hideEnd).toHaveReceivedEventTimes(0)

    await waitForOpacity(page, '0')
    await page.waitForChanges()

    expect(hideEnd).toHaveReceivedEventTimes(1)
  })

  it('does not take the end of the fade-in for the end of the hide', async () => {
    // A slow fade-out, so that the hide is still under way below.
    const page = await openBackdrop('1500ms')
    await waitForOpacity(page, '1')
    const hideEnd = await page.spyOnEvent('backdropHideEnd')

    // After a quick click the fade-in's `animationend` arrives when the
    // backdrop is already told to hide. When that happens is up to the
    // browser, so the late event is fired here, for the test to see it
    // every time.
    await page.$eval('ezp-backdrop', (el: any) => {
      el.visible = false
      el.dispatchEvent(new AnimationEvent('animationend', { animationName: 'host-in' }))
    })
    await page.waitForChanges()

    expect(hideEnd).toHaveReceivedEventTimes(0)

    await waitForOpacity(page, '0')
    await page.waitForChanges()

    expect(hideEnd).toHaveReceivedEventTimes(1)
  })

  it('hidden by its owner: fades out and announces only the end', async () => {
    const page = await openBackdrop()
    await waitForOpacity(page, '1')
    const hideStart = await page.spyOnEvent('backdropHideStart')
    const hideEnd = await page.spyOnEvent('backdropHideEnd')

    await page.$eval('ezp-backdrop', (el: any) => (el.visible = false))
    await waitForOpacity(page, '0')
    await page.waitForChanges()

    expect(hideStart).toHaveReceivedEventTimes(0)
    expect(hideEnd).toHaveReceivedEventTimes(1)
  })

  it('fades back in when it is shown again', async () => {
    const page = await openBackdrop()
    await waitForOpacity(page, '1')
    await page.$eval('ezp-backdrop', (el: any) => (el.visible = false))
    await waitForOpacity(page, '0')

    await page.$eval('ezp-backdrop', (el: any) => (el.visible = true))

    await waitForOpacity(page, '1')
    expect(await opacity(page)).toBe('1')
  })
})
