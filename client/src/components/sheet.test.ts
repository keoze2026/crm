import { describe, expect, it } from 'vitest'
import {
  addBtnCls, addRowCls, bandCls, cellCls, dateFieldCls, enterRow, fieldCls, headCls, idxCell, removeBtnCls,
  isEnterSubmit, missingWhen, rowCls, sheetStroke, tableCls, theadCls,
} from './sheet'

const classes = (s: string): string[] => s.split(/\s+/).filter(Boolean)

describe('sheet class strings', () => {
  it('makes the table fixed-layout so colgroup widths bind', () => {
    expect(classes(tableCls)).toContain('table-fixed')
    expect(classes(tableCls)).toContain('border-collapse')
  })

  it('joins the multi-line strings with a space, not run together', () => {
    for (const s of [tableCls, fieldCls, addBtnCls, removeBtnCls]) {
      expect(s).not.toMatch(/\S\[&/)
      expect(s).not.toMatch(/ {2}/)
    }
    expect(classes(tableCls)).toContain('[&_th]:border')
    expect(classes(fieldCls)).toContain('placeholder:text-slate-500')
    expect(classes(addBtnCls)).toContain('hover:bg-blue-500')
    expect(classes(removeBtnCls)).toContain('transition-colors')
  })

  it('builds the Sr. No. cell from the base cell padding plus the raised band', () => {
    expect(idxCell.startsWith(cellCls + ' ')).toBe(true)
    expect(classes(idxCell)).toContain('bg-[#0f1a2e]')
    expect(classes(idxCell)).toContain('font-bold')
  })

  it('builds the date field on top of the ordinary field control', () => {
    expect(dateFieldCls.startsWith(fieldCls + ' ')).toBe(true)
    expect(classes(dateFieldCls)).toContain('tabular-nums')
    expect(classes(dateFieldCls)).toContain('[&::-webkit-calendar-picker-indicator]:opacity-60')
  })

  it('shares the navy between the head row and the band', () => {
    expect(classes(theadCls)).toContain('bg-[#132a52]')
    expect(classes(bandCls)).toContain('bg-[#132a52]')
    expect(classes(headCls)).toContain('uppercase')
  })

  it('shades the add row lighter than a saved row', () => {
    expect(rowCls).toContain('bg-[#0a0e17]')
    expect(addRowCls).toContain('bg-[#0d1322]')
    expect(rowCls).not.toBe(addRowCls)
  })
})

describe('sheetStroke', () => {
  it('is an outline stroke that follows the text colour', () => {
    expect(sheetStroke).toEqual({
      fill: 'none', stroke: 'currentColor', strokeWidth: 2.4, strokeLinecap: 'round', strokeLinejoin: 'round',
    })
  })
})

describe('isEnterSubmit', () => {
  // Just the fields the check reads, shaped like a React keyboard event.
  const press = (
    key: string, target: Element,
    over: { defaultPrevented?: boolean; isComposing?: boolean; currentTarget?: Element } = {},
  ) => {
    let prevented = over.defaultPrevented ?? false
    const e = {
      key, target, currentTarget: over.currentTarget ?? target, defaultPrevented: prevented,
      nativeEvent: { isComposing: over.isComposing ?? false },
      preventDefault: () => { prevented = true },
    } as unknown as Parameters<typeof isEnterSubmit>[0]
    return { ok: isEnterSubmit(e), prevented: () => prevented }
  }

  it('submits on Enter in a field and stops the default', () => {
    const r = press('Enter', document.createElement('input'))
    expect(r.ok).toBe(true)
    expect(r.prevented()).toBe(true)
  })

  it('ignores other keys', () => {
    expect(press('a', document.createElement('input')).ok).toBe(false)
  })

  it('leaves a focused button to its own click, so the row is not added twice', () => {
    const btn = document.createElement('button')
    const icon = btn.appendChild(document.createElement('span'))
    expect(press('Enter', btn).ok).toBe(false)
    expect(press('Enter', icon).ok).toBe(false)
  })

  it('leaves text areas their new line', () => {
    expect(press('Enter', document.createElement('textarea')).ok).toBe(false)
  })

  it('skips a key a nested field already handled, and IME composition', () => {
    const input = document.createElement('input')
    expect(press('Enter', input, { defaultPrevented: true }).ok).toBe(false)
    expect(press('Enter', input, { isComposing: true }).ok).toBe(false)
  })

  it('submits from a field inside the row, but not from a panel drawn outside it', () => {
    const row = document.createElement('tr')
    const inside = row.appendChild(document.createElement('td')).appendChild(document.createElement('input'))
    // A picker's search box: React bubbles its keys to the row, the DOM does not hold it there.
    const floating = document.createElement('input')
    expect(press('Enter', inside, { currentTarget: row }).ok).toBe(true)
    const outside = press('Enter', floating, { currentTarget: row })
    expect(outside.ok).toBe(false)
    expect(outside.prevented()).toBe(false)
  })
})

describe('missingWhen', () => {
  it('marks a required cell only while it is empty', () => {
    expect(missingWhen(true)).toEqual({ 'data-missing': '' })
    expect(missingWhen(false)).toEqual({})
  })
})

describe('Enter on a row', () => {
  /** A sheet: saved rows, then a blank one, each cell an input unless told otherwise. */
  const sheet = (html: string) => {
    document.body.innerHTML = `<table><tbody>${html}</tbody></table>`
    return document.querySelector('table') as HTMLTableElement
  }
  const row = (id: string, attrs = '', cells = '<td><input name="a"></td><td><input name="b"></td>') =>
    `<tr id="${id}" ${attrs}><td>1</td>${cells}</tr>`
  const el = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T

  /** Enter pressed in `target`, handled by its row the way the row's onKeyDown would. */
  const enter = (target: HTMLElement, add?: () => unknown) => {
    target.focus()
    let prevented = false
    const e = {
      key: 'Enter', target, currentTarget: target.closest('tr'), defaultPrevented: false,
      nativeEvent: { isComposing: false },
      preventDefault: () => { prevented = true },
    } as unknown as Parameters<typeof enterRow>[0]
    enterRow(e, add)
    return { prevented: () => prevented }
  }
  /** Long enough for an awaited `add` and for the sheet's follow-up to settle. */
  const settle = () => new Promise((r) => setTimeout(r, 0))
  const focused = () => document.activeElement as HTMLElement

  it('moves from a saved row to the first cell of the blank row', () => {
    sheet(row('saved') + row('other') + row('blank', 'data-new-row'))
    const r = enter(el('#other [name=b]'))
    expect(focused()).toBe(el('#blank [name=a]'))
    expect(r.prevented()).toBe(true)
  })

  it('leaves the row, which is what saves it', () => {
    sheet(row('saved') + row('blank', 'data-new-row'))
    const left: string[] = []
    el('#saved').addEventListener('focusout', () => left.push('saved'))
    enter(el('#saved [name=a]'))
    expect(left).toEqual(['saved'])
  })

  it('goes to its own band\'s blank row on a sheet with one per department', () => {
    sheet(
      row('a1') + row('a-blank', 'data-new-row')
      + row('b1') + row('b-blank', 'data-new-row'),
    )
    enter(el('#a1 [name=a]'))
    expect(focused()).toBe(el('#a-blank [name=a]'))
    enter(el('#b1 [name=b]'))
    expect(focused()).toBe(el('#b-blank [name=a]'))
  })

  it('skips cells the cursor cannot type in', () => {
    sheet(row('saved') + row('blank', 'data-new-row',
      '<td><input name="ro" readonly></td><td><select name="off" disabled></select></td><td><select name="pick"></select></td>'))
    enter(el('#saved [name=a]'))
    expect(focused()).toBe(el('#blank [name=pick]'))
  })

  it('goes to the required cell instead of saving a row that lacks it', async () => {
    sheet(row('blank', 'data-new-row', '<td data-missing><input name="who"></td><td><input name="amount"></td>'))
    let added = 0
    enter(el('#blank [name=amount]'), () => { added += 1; return true })
    await settle()
    expect(added).toBe(0)
    expect(focused()).toBe(el('#blank [name=who]'))
  })

  it('holds a saved row with a required cell emptied, too', () => {
    sheet(row('saved', '', '<td data-missing><input name="who"></td><td><input name="amount"></td>') + row('blank', 'data-new-row'))
    enter(el('#saved [name=amount]'))
    expect(focused()).toBe(el('#saved [name=who]'))
  })

  it('saves the blank row and returns to its first cell for the next entry', async () => {
    sheet(row('saved') + row('blank', 'data-new-row'))
    let added = 0
    enter(el('#blank [name=b]'), async () => { added += 1; return true })
    // Not before the save has answered.
    expect(focused()).toBe(el('#blank [name=b]'))
    await settle()
    expect(added).toBe(1)
    expect(focused()).toBe(el('#blank [name=a]'))
  })

  it('stays put when the save was refused', async () => {
    sheet(row('blank', 'data-new-row'))
    // What every add() answers after a failed request or a guard that returned early.
    enter(el('#blank [name=b]'), async () => undefined)
    await settle()
    expect(focused()).toBe(el('#blank [name=b]'))
  })

  it('follows on when the saved row is swapped for a fresh one', async () => {
    const table = sheet(row('draft-0', 'data-new-row') + row('draft-1', 'data-new-row'))
    // The billing sheet drops the draft it recorded a moment after the save answers.
    enter(el('#draft-0 [name=b]'), async () => true)
    await settle()
    el('#draft-0').remove()
    await settle()
    expect(table.contains(focused())).toBe(true)
    expect(focused()).toBe(el('#draft-1 [name=a]'))
  })

  it('does not pull back a cursor the user has put somewhere else', async () => {
    sheet(row('saved') + row('blank', 'data-new-row'))
    const elsewhere = document.body.appendChild(document.createElement('input'))
    enter(el('#saved [name=a]'))
    elsewhere.focus()
    el('#saved').remove()
    await settle()
    expect(focused()).toBe(elsewhere)
  })

  it('still commits the cell when the sheet has no blank row', () => {
    sheet(row('saved'))
    const field = el('#saved [name=a]')
    enter(field)
    expect(focused()).not.toBe(field)
  })

  it('leaves buttons and note boxes to their own Enter', async () => {
    sheet(row('saved', '', '<td><button name="pick">x</button></td><td><textarea name="note"></textarea></td>')
      + row('blank', 'data-new-row'))
    for (const name of ['pick', 'note']) {
      const field = el(`#saved [name=${name}]`)
      const r = enter(field)
      expect(focused()).toBe(field)
      expect(r.prevented()).toBe(false)
    }
  })
})
