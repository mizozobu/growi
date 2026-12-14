import { toLegacyUserShape } from '@growi/core/dist/models/serializers';
import { Schema, Types } from 'mongoose';

import type { externalusergrouprelations } from '~/generated/prisma/client';
import { Prisma } from '~/generated/prisma/client';
import type { ObjectIdLike } from '~/server/interfaces/mongoose-utils';
import type { prisma } from '~/utils/prisma';

import { getOrCreateModel } from '../../../../server/util/mongoose-utils';
import type { ExternalUserGroupRow } from './external-user-group';
import { extension as externalUserGroupExtension } from './external-user-group';

// TODO: remove mongoose model and use `prisma db push` after all models are migrated to prisma.
// Until then, use mongoose to automatically create collections and indexes when connected.
const schema = new Schema(
  {
    relatedGroup: {
      type: Schema.Types.ObjectId,
      ref: 'ExternalUserGroup',
      required: true,
    },
    relatedUser: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  },
);
getOrCreateModel('ExternalUserGroupRelation', schema);

// `_id` / `__v` are the backward-compat aliases declared in the extension below.
export type ExternalUserGroupRelationRow = externalusergrouprelations & {
  _id: string;
  __v: number;
};

type HasId = { _id: ObjectIdLike };

export const extension = Prisma.defineExtension((baseClient) => {
  // the `_id` / `__v` aliases of the groups are typed only through their own extension
  const client = baseClient.$extends(externalUserGroupExtension);
  return client.$extends({
    result: {
      externalusergrouprelations: {
        // for backward compatibility with mongoose
        _id: {
          needs: { id: true },
          compute(model) {
            return model.id;
          },
        },
        // for backward compatibility with mongoose
        __v: {
          needs: { v: true },
          compute(model) {
            return model.v;
          },
        },
      },
    },
    model: {
      externalusergrouprelations: {
        createRelations(
          groupIds: ObjectIdLike[],
          user: HasId,
        ): Promise<{ count: number }> {
          // MongoDB rejects an empty createMany ("No documents provided to insert_many")
          if (groupIds.length === 0) {
            return Promise.resolve({ count: 0 });
          }

          const context =
            Prisma.getExtensionContext<
              typeof prisma.externalusergrouprelations
            >(this);

          return context.createMany({
            data: groupIds.map((groupId) => ({
              relatedGroupId: String(groupId),
              relatedUserId: String(user._id),
            })),
          });
        },

        removeAllByUserGroups(
          groupsToDelete: Pick<ExternalUserGroupRow, 'id'>[],
        ): Promise<{ count: number }> {
          const context =
            Prisma.getExtensionContext<
              typeof prisma.externalusergrouprelations
            >(this);

          return context.deleteMany({
            where: { relatedGroupId: { in: groupsToDelete.map((g) => g.id) } },
          });
        },

        /**
         * Remove relations whose group or user no longer exists.
         */
        async removeAllInvalidRelations(): Promise<{ count: number }> {
          const context =
            Prisma.getExtensionContext<
              typeof prisma.externalusergrouprelations
            >(this);

          const relations = await context.findMany();
          const [groups, users] = await Promise.all([
            client.externalusergroups.findMany({
              where: { id: { in: relations.map((r) => r.relatedGroupId) } },
              select: { id: true },
            }),
            client.users.findMany({
              where: { id: { in: relations.map((r) => r.relatedUserId) } },
              select: { id: true },
            }),
          ]);
          const groupIds = new Set(groups.map((g) => g.id));
          const userIds = new Set(users.map((u) => u.id));

          const invalidIds = relations
            .filter(
              (r) =>
                !groupIds.has(r.relatedGroupId) ||
                !userIds.has(r.relatedUserId),
            )
            .map((r) => r.id);
          return context.deleteMany({ where: { id: { in: invalidIds } } });
        },

        /**
         * @returns unique ids of the users related to any of the groups
         */
        async findAllUserIdsForUserGroups(
          userGroupIds: ObjectIdLike[],
        ): Promise<string[]> {
          const context =
            Prisma.getExtensionContext<
              typeof prisma.externalusergrouprelations
            >(this);

          const relations = await context.findMany({
            where: { relatedGroupId: { in: userGroupIds.map(String) } },
            select: { relatedUserId: true },
          });
          return [...new Set(relations.map((r) => r.relatedUserId))];
        },

        async findAllUserGroupIdsRelatedToUser(
          user: HasId,
        ): Promise<Types.ObjectId[]> {
          const context =
            Prisma.getExtensionContext<
              typeof prisma.externalusergrouprelations
            >(this);

          const relations = await context.findMany({
            where: { relatedUserId: String(user._id) },
            select: { relatedGroupId: true },
          });
          return relations.map((r) => new Types.ObjectId(r.relatedGroupId));
        },

        async findAllGroupsForUser(
          user: HasId,
        ): Promise<ExternalUserGroupRow[]> {
          const context =
            Prisma.getExtensionContext<
              typeof prisma.externalusergrouprelations
            >(this);

          const relations = await context.findMany({
            where: { relatedUserId: String(user._id) },
          });
          const groups = await client.externalusergroups.findMany({
            where: { id: { in: relations.map((r) => r.relatedGroupId) } },
          });
          const groupById = new Map(groups.map((g) => [g.id, g]));
          // keep the relations' order; relations whose group is gone are dropped
          // `parent` is the Mongoose-era name of `parentId`, which API responses still expose
          return relations.flatMap((r) => {
            const group = groupById.get(r.relatedGroupId);
            return group != null ? [{ ...group, parent: group.parentId }] : [];
          });
        },

        /**
         * Relations of the groups, each with its `relatedUser` replaced by the user,
         * as `.populate('relatedUser')` did.
         */
        async findByGroupsWithRelatedUser(groupIds: string[]) {
          const context =
            Prisma.getExtensionContext<
              typeof prisma.externalusergrouprelations
            >(this);

          const relations = await context.findMany({
            where: { relatedGroupId: { in: groupIds } },
            include: { relatedUser: true },
          });
          // answer with the stored field names, which the API responses expose
          return relations.map(
            ({ relatedGroupId, relatedUserId, relatedUser, ...r }) => ({
              ...r,
              relatedGroup: relatedGroupId,
              relatedUser: toLegacyUserShape(relatedUser),
            }),
          );
        },

        countByGroupIdsAndUser(
          userGroupIds: ObjectIdLike[],
          user: HasId,
        ): Promise<number> {
          const context =
            Prisma.getExtensionContext<
              typeof prisma.externalusergrouprelations
            >(this);

          return context.count({
            where: {
              relatedGroupId: { in: userGroupIds.map(String) },
              relatedUserId: String(user._id),
            },
          });
        },

        /**
         * @returns `group` and its descendants that the user belongs to, nearest first.
         * A descendant is reached only through groups the user belongs to.
         */
        async findGroupsWithDescendantsByGroupAndUser(
          group: ExternalUserGroupRow,
          user: HasId,
        ): Promise<ExternalUserGroupRow[]> {
          const context =
            Prisma.getExtensionContext<
              typeof prisma.externalusergrouprelations
            >(this);

          const relations = await context.findMany({
            where: { relatedUserId: String(user._id) },
            select: { relatedGroupId: true },
          });
          const memberGroups = await client.externalusergroups.findMany({
            where: { id: { in: relations.map((r) => r.relatedGroupId) } },
          });

          // Each group is taken out once, which also stops on cyclic parents
          const remaining = new Map(memberGroups.map((g) => [g.id, g]));
          remaining.delete(group.id);

          const result = [group];
          let parentIds = new Set([group.id]);
          while (parentIds.size > 0) {
            const children = [...remaining.values()].filter(
              (g) => g.parentId != null && parentIds.has(g.parentId),
            );
            for (const child of children) {
              remaining.delete(child.id);
            }
            result.push(...children);
            parentIds = new Set(children.map((g) => g.id));
          }
          return result;
        },
      },
    },
  });
});
