import { describe, expect, it } from 'vitest'
import { getDatePromptRequest, promptDate, settleDatePromptRequest } from './date-prompt-requests'

describe('promptDate', () => {
  it('settles with the picked day, and clears the request first', async () => {
    const picked = promptDate()
    const request = getDatePromptRequest()!
    settleDatePromptRequest(request, '2026-12-24')
    expect(getDatePromptRequest()).toBeNull()
    expect(await picked).toBe('2026-12-24')
  })

  it('cancels a calendar another one replaced, so its caller is not left waiting', async () => {
    const first = promptDate({ title: 'First' })
    const second = promptDate({ title: 'Second' })
    expect(await first).toBeNull()
    const request = getDatePromptRequest()!
    expect(request.options.title).toBe('Second')
    settleDatePromptRequest(request, '2026-12-25')
    expect(await second).toBe('2026-12-25')
  })
})
