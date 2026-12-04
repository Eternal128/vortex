import {ClockIcon} from '@sanity/icons/Clock'
import {defineArrayMember, defineField, defineType} from 'sanity'

/**
 * A sliding-window request counter (`rateLimit.<scope>.<hash>`; the dot keeps it private). The web
 * app records each search and each plan copy here so its limits hold across serverless instances.
 * The identity is an HMAC hash: no IP address or user id is stored. App state, never authored here.
 */
export const rateLimit = defineType({
  name: 'rateLimit',
  title: 'Rate limit',
  type: 'document',
  icon: ClockIcon,
  readOnly: true,
  fields: [
    defineField({name: 'scope', type: 'string', description: 'What is being limited, e.g. search.'}),
    defineField({
      name: 'hits',
      description: 'When each admitted request arrived, pruned to the current window.',
      type: 'array',
      of: [defineArrayMember({type: 'datetime'})],
    }),
  ],
  preview: {
    select: {scope: 'scope', hits: 'hits'},
    prepare: ({scope, hits}) => ({title: scope ?? 'Rate limit', subtitle: `${hits?.length ?? 0} in the window`}),
  },
})
