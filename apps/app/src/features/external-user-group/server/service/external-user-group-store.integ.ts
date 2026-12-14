import type { IUser } from '@growi/core';
import mongoose from 'mongoose';
import { mock } from 'vitest-mock-extended';

import { getInstance } from '^/test/setup/crowi';

import { PageActionOnGroupDelete } from '~/interfaces/user-group';
import UserGroupService from '~/server/service/user-group';
import { prisma } from '~/utils/prisma';

import { externalUserGroupStore } from './external-user-group-store';

describe('externalUserGroupStore', () => {
  const userId = new mongoose.Types.ObjectId().toString();
  let userGroupService: UserGroupService;

  beforeAll(async () => {
    userGroupService = new UserGroupService(await getInstance());
  });

  afterEach(async () => {
    await prisma.externalusergrouprelations.deleteMany({
      where: { relatedUserId: userId },
    });
    await prisma.externalusergroups.deleteMany({
      where: { externalId: 'store-integ' },
    });
  });

  it('leaves no relation behind when a group is removed completely', async () => {
    const group = await prisma.externalusergroups.create({
      data: {
        name: 'store-integ',
        externalId: 'store-integ',
        provider: 'ldap',
      },
    });
    await prisma.externalusergrouprelations.createRelations([group.id], {
      _id: userId,
    });

    await userGroupService.removeCompletelyByRootGroupIdWithStore(
      group.id,
      PageActionOnGroupDelete.publicize,
      mock<IUser>(),
      externalUserGroupStore,
    );

    expect(
      await prisma.externalusergrouprelations.count({
        where: { relatedUserId: userId },
      }),
    ).toBe(0);
  });
});
