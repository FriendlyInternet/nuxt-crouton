<script setup lang="ts">
/**
 * UserList Component
 *
 * Paginated user table with search, filter, and actions.
 * Includes modals for ban and create user forms.
 */
import { ref, watch, onMounted } from 'vue'
import type { AdminUserListItem, UserListFilters, CreateUserPayload } from '../../../types/admin'
import { formatDate } from '../../utils/format'

const { t } = useT()

interface Props {
  /** Initial page size */
  pageSize?: number
}

const props = withDefaults(defineProps<Props>(), {
  pageSize: 20
})

const notify = useNotify()
const {
  users,
  total,
  page,
  totalPages,
  loading,
  error,
  getUsers,
  banUser,
  unbanUser,
  deleteUser,
  createUser
} = useAdminUsers()

const { startImpersonation } = useImpersonation()

// Filter state
const search = ref('')
const statusFilter = ref<'all' | 'active' | 'banned'>('all')

// Modal state
const showBanModal = ref(false)
const showDeleteModal = ref(false)
const showCreateModal = ref(false)
const selectedUser = ref<AdminUserListItem | null>(null)
const actionLoading = ref(false)

// Table columns
const columns = computed(() => [
  { accessorKey: 'name', id: 'name', header: t('superAdmin.users.name') },
  { accessorKey: 'email', id: 'email', header: t('superAdmin.users.email') },
  { accessorKey: 'banned', id: 'status', header: t('superAdmin.users.status') },
  { accessorKey: 'membershipCount', id: 'membershipCount', header: t('superAdmin.users.teams') },
  { accessorKey: 'createdAt', id: 'createdAt', header: t('superAdmin.users.created') },
  { accessorKey: 'id', id: 'actions', header: '' }
])

// Load users on mount and when filters change
async function loadUsers(pageNum = 1) {
  const filters: UserListFilters = {
    page: pageNum,
    pageSize: props.pageSize,
    search: search.value || undefined,
    status: statusFilter.value !== 'all' ? statusFilter.value : undefined
  }
  await getUsers(filters)
}

// Debounced search
const debouncedSearch = useDebounceFn(() => {
  loadUsers(1)
}, 300)

watch(search, () => {
  debouncedSearch()
})

watch(statusFilter, () => {
  loadUsers(1)
})

onMounted(() => {
  loadUsers()
})

// Action handlers
function handleBan(user: AdminUserListItem) {
  selectedUser.value = user
  showBanModal.value = true
}

function handleUnban(user: AdminUserListItem) {
  selectedUser.value = user
  confirmUnban()
}

function handleDelete(user: AdminUserListItem) {
  selectedUser.value = user
  showDeleteModal.value = true
}

async function handleImpersonate(user: AdminUserListItem) {
  try {
    await startImpersonation(user.id)
  } catch (e) {
    notify.error(t('superAdmin.users.impersonationFailed'), { description: e instanceof Error ? e.message : t('errors.generic') })
  }
}

async function confirmBan(payload: { reason: string, duration: number | null }) {
  if (!selectedUser.value) return

  actionLoading.value = true
  try {
    await banUser(selectedUser.value.id, payload)
    notify.success(t('superAdmin.users.userBanned'), { description: t('superAdmin.users.userBannedDescription', { name: selectedUser.value.name }) })
    showBanModal.value = false
    selectedUser.value = null
  } catch (e) {
    notify.error(t('superAdmin.users.failedToBan'), { description: e instanceof Error ? e.message : t('errors.generic') })
  } finally {
    actionLoading.value = false
  }
}

async function confirmUnban() {
  if (!selectedUser.value) return

  actionLoading.value = true
  try {
    await unbanUser(selectedUser.value.id)
    notify.success(t('superAdmin.users.userUnbanned'), { description: t('superAdmin.users.userUnbannedDescription', { name: selectedUser.value.name }) })
    selectedUser.value = null
  } catch (e) {
    notify.error(t('superAdmin.users.failedToUnban'), { description: e instanceof Error ? e.message : t('errors.generic') })
  } finally {
    actionLoading.value = false
  }
}

async function confirmDelete() {
  if (!selectedUser.value) return

  actionLoading.value = true
  try {
    await deleteUser(selectedUser.value.id)
    notify.success(t('superAdmin.users.userDeleted'), { description: t('superAdmin.users.userDeletedDescription', { name: selectedUser.value.name }) })
    showDeleteModal.value = false
    selectedUser.value = null
  } catch (e) {
    notify.error(t('superAdmin.users.failedToDelete'), { description: e instanceof Error ? e.message : t('errors.generic') })
  } finally {
    actionLoading.value = false
  }
}

async function handleCreateUser(payload: CreateUserPayload) {
  actionLoading.value = true
  try {
    await createUser(payload)
    notify.success(t('superAdmin.users.userCreated'), { description: t('superAdmin.users.userCreatedDescription', { name: payload.name }) })
    showCreateModal.value = false
    loadUsers(1)
  } catch (e) {
    notify.error(t('superAdmin.users.failedToCreate'), { description: e instanceof Error ? e.message : t('errors.generic') })
  } finally {
    actionLoading.value = false
  }
}

</script>

<template>
  <div class="space-y-4">
    <!-- Header with search and filters -->
    <div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div class="flex flex-1 gap-2">
        <UInput
          v-model="search"
          :placeholder="t('superAdmin.users.searchPlaceholder')"
          icon="i-lucide-search"
          class="max-w-xs"
        />
        <USelect
          v-model="statusFilter"
          :items="[
            { value: 'all', label: t('superAdmin.users.filterAll') },
            { value: 'active', label: t('superAdmin.users.filterActive') },
            { value: 'banned', label: t('superAdmin.users.filterBanned') }
          ]"
          value-key="value"
          class="w-32"
        />
      </div>
      <UButton
        color="primary"
        icon="i-lucide-plus"
        @click="showCreateModal = true"
      >
        {{ t('superAdmin.users.createUser') }}
      </UButton>
    </div>

    <!-- Error state -->
    <UAlert
      v-if="error"
      color="error"
      variant="soft"
      icon="i-lucide-triangle-alert"
      :title="error"
    />

    <!-- Table -->
    <UTable
      :columns="columns"
      :rows="users"
      :loading="loading"
    >
      <template #name-cell="{ row }">
        <div class="flex items-center gap-2">
          <UAvatar
            :src="(row.original as any).image"
            :alt="(row.original as any).name"
            size="sm"
          />
          <div>
            <p class="font-medium text-gray-900 dark:text-white">
              {{ row.original.name }}
            </p>
            <div
              v-if="row.original.superAdmin"
              class="flex items-center gap-1"
            >
              <UIcon
                name="i-lucide-shield-check"
                class="size-3 text-amber-500"
              />
              <span class="text-xs text-amber-600 dark:text-amber-400">{{ t('superAdmin.title') }}</span>
            </div>
          </div>
        </div>
      </template>

      <template #email-cell="{ row }">
        <div class="flex items-center gap-1">
          <span class="text-gray-600 dark:text-gray-400">{{ row.original.email }}</span>
          <UIcon
            v-if="row.original.emailVerified"
            name="i-lucide-badge-check"
            class="size-4 text-green-500"
          />
        </div>
      </template>

      <template #status-cell="{ row }">
        <UBadge
          :color="row.original.banned ? 'error' : 'success'"
          variant="soft"
        >
          {{ row.original.banned ? t('superAdmin.users.statusBanned') : t('superAdmin.users.statusActive') }}
        </UBadge>
      </template>

      <template #membershipCount-cell="{ row }">
        <span class="text-gray-600 dark:text-gray-400">
          {{ row.original.membershipCount }}
        </span>
      </template>

      <template #createdAt-cell="{ row }">
        <span class="text-gray-600 dark:text-gray-400">
          {{ formatDate(row.original.createdAt as any) }}
        </span>
      </template>

      <template #actions-cell="{ row }">
        <AdminUserActions
          :user="row.original"
          :loading="actionLoading && selectedUser?.id === row.original.id"
          @ban="handleBan"
          @unban="handleUnban"
          @delete="handleDelete"
          @impersonate="handleImpersonate"
        />
      </template>
    </UTable>

    <!-- Pagination -->
    <div
      v-if="totalPages > 1"
      class="flex justify-center"
    >
      <UPagination
        :model-value="page"
        :total="total"
        :page-count="pageSize"
        @update:model-value="loadUsers"
      />
    </div>

    <!-- Ban Modal -->
    <UModal v-model:open="showBanModal">
      <template #content>
        <div class="p-6">
          <h3 class="mb-4 text-lg font-semibold text-gray-900 dark:text-white">
            {{ t('superAdmin.users.banUser') }}
          </h3>
          <AdminUserBanForm
            v-if="selectedUser"
            :user="selectedUser"
            :loading="actionLoading"
            @submit="confirmBan"
            @cancel="showBanModal = false"
          />
        </div>
      </template>
    </UModal>

    <!-- Delete Confirmation Modal -->
    <UModal v-model:open="showDeleteModal">
      <template #content>
        <div class="p-6">
          <h3 class="mb-2 text-lg font-semibold text-gray-900 dark:text-white">
            {{ t('superAdmin.users.deleteConfirmTitle') }}
          </h3>
          <p class="mb-4 text-gray-600 dark:text-gray-400">
            {{ t('superAdmin.users.deleteConfirmMessage', { name: selectedUser?.name }) }}
          </p>
          <div class="flex justify-end gap-2">
            <UButton
              color="neutral"
              variant="ghost"
              :disabled="actionLoading"
              @click="showDeleteModal = false"
            >
              {{ t('common.cancel') }}
            </UButton>
            <UButton
              color="error"
              :loading="actionLoading"
              @click="confirmDelete"
            >
              {{ t('superAdmin.users.deleteUser') }}
            </UButton>
          </div>
        </div>
      </template>
    </UModal>

    <!-- Create User Modal -->
    <UModal v-model:open="showCreateModal">
      <template #content>
        <div class="p-6">
          <h3 class="mb-4 text-lg font-semibold text-gray-900 dark:text-white">
            {{ t('superAdmin.users.createUser') }}
          </h3>
          <AdminUserCreateForm
            :loading="actionLoading"
            @submit="handleCreateUser"
            @cancel="showCreateModal = false"
          />
        </div>
      </template>
    </UModal>
  </div>
</template>
