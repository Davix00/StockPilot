import type { OlderLinks } from './view.ts'

/** Links that chose one line or one supplier by its id, before each column had its filter. */
export function chosenById(name: string, field: string, textOf: (id: string) => string | undefined): OlderLinks {
  return {
    names: [name],
    read: (params) => {
      const id = params.get(name)
      return { [field]: (id && textOf(id)) || null }
    },
  }
}

export const allOlder = (...links: OlderLinks[]): OlderLinks => ({
  names: links.flatMap((link) => link.names),
  read: (params) => Object.assign({}, ...links.map((link) => link.read(params))),
})
