import Jwt from '@hapi/jwt'

import { buildProfile } from './profile.js'

const RELATIONSHIP_ID = 'rel-1'

const createToken = (overrides = {}) =>
  Jwt.token.generate(
    {
      sessionId: 'session-1',
      contactId: 'crn-1',
      firstName: 'Aren',
      lastName: 'Valtoris-Okafor',
      email: 'valtorisokafor@example.com',
      currentRelationshipId: RELATIONSHIP_ID,
      relationships: [
        `${RELATIONSHIP_ID}:310100101:Port of Grimsby:1:External:0`
      ],
      roles: [`${RELATIONSHIP_ID}:CompetentAuthority:3`],
      ...overrides
    },
    { key: 'secret', algorithm: 'HS256' }
  )

describe('#buildProfile', () => {
  test('builds the profile from the token claims', () => {
    expect(buildProfile(createToken())).toEqual({
      sessionId: 'session-1',
      userId: 'crn-1',
      name: 'Aren Valtoris-Okafor',
      organisationId: RELATIONSHIP_ID,
      email: 'valtorisokafor@example.com',
      roles: ['CompetentAuthority'],
      organisationName: 'Port of Grimsby'
    })
  })

  test('only includes active roles for the current relationship', () => {
    const token = createToken({
      roles: [
        `${RELATIONSHIP_ID}:CompetentAuthority:3`,
        `${RELATIONSHIP_ID}:Pending:1`,
        'other-rel:Admin:3'
      ]
    })

    expect(buildProfile(token).roles).toEqual(['CompetentAuthority'])
  })

  test('returns no roles when the claim is missing', () => {
    expect(buildProfile(createToken({ roles: undefined })).roles).toEqual([])
  })

  test('leaves the organisation name undefined when the relationship is not found', () => {
    const token = createToken({
      relationships: ['other-rel:1:Other:1:External:0']
    })

    expect(buildProfile(token).organisationName).toBeUndefined()
  })

  test('leaves the organisation name undefined when relationships are missing', () => {
    expect(
      buildProfile(createToken({ relationships: undefined })).organisationName
    ).toBeUndefined()
  })

  test('does not copy unlisted claims into the profile', () => {
    const profile = buildProfile(
      createToken({ unlisted: 'some value', relationships: [] })
    )

    expect(profile).not.toHaveProperty('unlisted')
    expect(Object.keys(profile).sort()).toEqual(
      [
        'name',
        'organisationId',
        'organisationName',
        'roles',
        'sessionId',
        'userId',
        'email'
      ].sort()
    )
  })
})
