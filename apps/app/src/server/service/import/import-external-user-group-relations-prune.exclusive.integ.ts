/**
 * `externalusergrouprelations.relatedUser` / `relatedGroup` are required Prisma
 * relations, and an import can leave either one pointing at nothing.
 *
 * The prune removes every invalid relation in the database, hence the
 * `.exclusive.` file name.
 */

import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mock } from 'vitest-mock-extended';

import { ImportMode } from '~/models/admin/import-mode';
import type Crowi from '~/server/crowi';
import type UserEvent from '~/server/events/user';
import { GrowiBridgeService } from '~/server/service/growi-bridge';
import { ImportService } from '~/server/service/import/import';
import { prisma } from '~/utils/prisma';

const USER_ID = '0123456789abcdef01470001';
const GROUP_ID = '0123456789abcdef01470002';
const MISSING_ID = '0123456789abcdef01470099';

describe('ImportService.import — pruning orphaned external user group relations', () => {
  let importService: ImportService;
  let tmpDir: string;
  let importsDir: string;

  const relation = (relatedGroupId: string, relatedUserId: string) => ({
    relatedGroupId,
    relatedUserId,
  });

  const readRelations = async () => {
    const relations = await prisma.externalusergrouprelations.findMany();
    return relations.map((r) => [r.relatedGroupId, r.relatedUserId]);
  };

  const runImport = async (
    collectionName: string,
    mode: ImportMode,
  ): Promise<void> => {
    const jsonFileName = `${collectionName}.json`;
    await fs.writeFile(path.join(importsDir, jsonFileName), '[]');
    await importService.import(
      [collectionName],
      new Map([[collectionName, { mode, jsonFileName, overwriteParams: {} }]]),
    );
  };

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'import-relations-'));
    importsDir = path.join(tmpDir, 'imports');
    await fs.mkdir(importsDir, { recursive: true });

    const crowi = mock<Crowi>({
      tmpDir,
      events: {
        page: mock<EventEmitter>(),
        user: mock<UserEvent>(),
        admin: new EventEmitter(),
      },
    });
    crowi.growiBridgeService = new GrowiBridgeService(crowi);
    importService = new ImportService(crowi);
  }, 120_000);

  beforeEach(async () => {
    await prisma.users.create({
      data: { id: USER_ID, username: 'import-relations-prune' },
    });
    await prisma.externalusergroups.create({
      data: {
        id: GROUP_ID,
        name: 'import-relations-prune',
        externalId: 'import-relations-prune',
        provider: 'ldap',
      },
    });
    await prisma.externalusergrouprelations.createMany({
      data: [
        relation(GROUP_ID, USER_ID),
        relation(GROUP_ID, MISSING_ID),
        relation(MISSING_ID, USER_ID),
      ],
    });
  });

  afterEach(async () => {
    // relations first: a group or user that is still referenced cannot be deleted
    await prisma.externalusergrouprelations.deleteMany();
    await prisma.externalusergroups.deleteMany();
    await prisma.users.deleteMany({ where: { id: USER_ID } });
  });

  afterAll(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  test.each([
    'users',
    'externalusergroups',
    'externalusergrouprelations',
  ])('keeps only the relations whose group and user exist after importing %s', async (collectionName) => {
    await runImport(collectionName, ImportMode.insert);

    expect(await readRelations()).toEqual([[GROUP_ID, USER_ID]]);
  });

  test('removes every relation of the groups that a flushAndInsert dropped', async () => {
    await runImport('externalusergroups', ImportMode.flushAndInsert);

    expect(await readRelations()).toEqual([]);
  });
});
