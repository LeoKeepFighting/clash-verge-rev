import {
  ArrowDropDown,
  Check,
  CloudUploadOutlined,
  DnsOutlined,
  EventOutlined,
  LaunchOutlined,
  LocalFireDepartmentRounded,
  SpeedOutlined,
  StorageOutlined,
  UpdateOutlined,
} from '@mui/icons-material'
import {
  Box,
  Button,
  ClickAwayListener,
  LinearProgress,
  Link,
  MenuList,
  MenuItem,
  Popper,
  type PopperProps,
  Stack,
  Typography,
  alpha,
  keyframes,
  useTheme,
} from '@mui/material'
import { useLockFn } from 'ahooks'
import dayjs from 'dayjs'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'

import { useProfiles } from '@/hooks/use-profiles'
import { useAppRefreshers } from '@/providers/app-data-context'
import { updateProfile } from '@/services/cmds'
import { mutate } from '@/services/mutate'
import { showNotice } from '@/services/notice-service'
import {
  getProfileSwitch,
  selectProfile,
  subscribeProfileSwitch,
} from '@/services/profiles'
import { isValidUrl } from '@/utils/network'
import { openExternalUrl } from '@/utils/open-external-url'
import parseTraffic from '@/utils/parse-traffic'

import { EnhancedCard } from './enhanced-card'

// 定义旋转动画
const round = keyframes`
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
`

// 头部实体按钮：黑底白字，暗色主题下自动反色，避免黑按钮消失在暗底上
const headerButtonSx = {
  bgcolor: 'text.primary',
  color: 'background.paper',
  borderRadius: 1.5,
  textTransform: 'none',
  flexShrink: 0,
  '&:hover': { bgcolor: 'text.primary', opacity: 0.85 },
}

// 头部图标按钮：无文字，悬停提示与 aria-label 复用动作 i18n 键
const iconButtonSx = {
  ...headerButtonSx,
  minWidth: 0,
  px: '8px',
}

// 下拉菜单宽度跟随选择框（锚点）宽度，与"当前节点"卡一致；订阅名过长时在菜单项内截断
const switcherModifiers: PopperProps['modifiers'] = [
  {
    name: 'matchAnchorWidth',
    enabled: true,
    phase: 'beforeRead',
    fn: ({ state }) => {
      state.styles.popper.width = `${state.rects.reference.width}px`
    },
  },
]

// 辅助函数解析URL和过期时间
const parseUrl = (url?: string) => {
  if (!url) return '-'
  if (isValidUrl(url)) return new URL(url).host
  return 'local'
}

const parseExpire = (expire?: number) => {
  if (!expire) return '-'
  return dayjs(expire * 1000).format('YYYY-MM-DD')
}

const openProfileHome = (url: string) => {
  void openExternalUrl(url).catch(showNotice.error)
}

type ProfileItem = IProfileItem

interface HomeProfileCardProps {
  current: ProfileItem | null | undefined
  onProfileUpdated?: () => void
}

// 提取独立组件减少主组件复杂度
const ProfileDetails = ({
  current,
  updating,
}: {
  current: ProfileItem
  updating: boolean
}) => {
  const { t } = useTranslation()
  const theme = useTheme()

  const usedTraffic = useMemo(() => {
    if (!current.extra) return 0
    return current.extra.upload + current.extra.download
  }, [current.extra])

  const trafficPercentage = useMemo(() => {
    if (!current.extra || !current.extra.total || current.extra.total <= 0)
      return 0
    return Math.min(Math.round((usedTraffic / current.extra.total) * 100), 100)
  }, [current.extra, usedTraffic])

  return (
    <Box>
      <Stack spacing={2}>
        {current.url && (
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <DnsOutlined fontSize="small" color="action" />
            <Typography
              variant="body2"
              color="text.secondary"
              noWrap
              sx={{ display: 'flex', alignItems: 'center' }}
            >
              <span style={{ flexShrink: 0 }}>{t('shared.labels.from')}: </span>
              {current.home ? (
                <Link
                  component="button"
                  onClick={() => current.home && openProfileHome(current.home)}
                  sx={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    minWidth: 0,
                    maxWidth: 'calc(100% - 40px)',
                    ml: 0.5,
                    fontWeight: 'medium',
                  }}
                  title={parseUrl(current.url)}
                >
                  <Typography
                    component="span"
                    sx={{
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      minWidth: 0,
                      flex: 1,
                    }}
                  >
                    {parseUrl(current.url)}
                  </Typography>
                  <LaunchOutlined
                    fontSize="inherit"
                    sx={{
                      ml: 0.5,
                      fontSize: '0.8rem',
                      opacity: 0.7,
                      flexShrink: 0,
                    }}
                  />
                </Link>
              ) : (
                <Typography
                  component="span"
                  sx={{
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    minWidth: 0,
                    flex: 1,
                    ml: 0.5,
                    fontWeight: 'medium',
                  }}
                  title={parseUrl(current.url)}
                >
                  {parseUrl(current.url)}
                </Typography>
              )}
            </Typography>
          </Stack>
        )}

        {current.updated && (
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <UpdateOutlined
              fontSize="small"
              color="action"
              sx={{
                animation: updating ? `${round} 1.5s linear infinite` : 'none',
              }}
            />
            <Typography variant="body2" color="text.secondary">
              {t('shared.labels.updateTime')}:{' '}
              <Box component="span" sx={{ fontWeight: 'medium' }}>
                {dayjs(current.updated * 1000).format('YYYY-MM-DD HH:mm')}
              </Box>
            </Typography>
          </Stack>
        )}

        {current.extra && (
          <>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              <SpeedOutlined fontSize="small" color="action" />
              <Typography variant="body2" color="text.secondary">
                {t('shared.labels.usedTotal')}:{' '}
                <Box component="span" sx={{ fontWeight: 'medium' }}>
                  {parseTraffic(usedTraffic)} /{' '}
                  {parseTraffic(current.extra.total)}
                </Box>
              </Typography>
            </Stack>

            {current.extra.expire > 0 && (
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <EventOutlined fontSize="small" color="action" />
                <Typography variant="body2" color="text.secondary">
                  {t('shared.labels.expireTime')}:{' '}
                  <Box component="span" sx={{ fontWeight: 'medium' }}>
                    {parseExpire(current.extra.expire)}
                  </Box>
                </Typography>
              </Stack>
            )}

            <Box sx={{ mt: 1 }}>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ mb: 0.5, display: 'block' }}
              >
                {trafficPercentage}%
              </Typography>
              <LinearProgress
                variant="determinate"
                value={trafficPercentage}
                sx={{
                  height: 8,
                  borderRadius: 4,
                  backgroundColor: alpha(theme.palette.primary.main, 0.12),
                }}
              />
            </Box>
          </>
        )}
      </Stack>
    </Box>
  )
}

// 提取空配置组件
const EmptyProfile = ({ onClick }: { onClick: () => void }) => {
  const { t } = useTranslation()

  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        py: 2.4,
        cursor: 'pointer',
        '&:hover': { bgcolor: 'action.hover' },
        borderRadius: 2,
      }}
      onClick={onClick}
    >
      <CloudUploadOutlined
        sx={{ fontSize: 60, color: 'primary.main', mb: 2 }}
      />
      <Typography variant="h6" gutterBottom>
        {t('profiles.page.actions.import')} {t('profiles.page.title')}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {t('profiles.components.card.labels.clickToImport')}
      </Typography>
    </Box>
  )
}

export const HomeProfileCard = ({
  current,
  onProfileUpdated,
}: HomeProfileCardProps) => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { refreshAll } = useAppRefreshers()
  const { profiles } = useProfiles()
  const [switcherOpen, setSwitcherOpen] = useState(false)
  const switcherAnchorRef = useRef<HTMLButtonElement>(null)
  const switchSnapshot = useSyncExternalStore(
    subscribeProfileSwitch,
    getProfileSwitch,
  )
  const pendingSwitchRef = useRef(false)

  // merge/script/rules 等扩展项名字为空且不可订阅，选择框只列 local/remote 订阅
  const profileItems = useMemo(
    () =>
      (profiles?.items ?? []).filter(
        (p): p is ProfileItem =>
          p != null && (p.type === 'local' || p.type === 'remote'),
      ),
    [profiles],
  )

  const handleSwitch = useCallback(
    (uid: string | null | undefined) => {
      setSwitcherOpen(false)
      if (!uid || uid === profiles?.current) return
      pendingSwitchRef.current = true
      selectProfile(uid, false, profiles?.current)
    },
    [profiles],
  )

  // selectProfile 只负责排队，切换异步完成；等快照回到 null 再刷新，
  // 避免用旧订阅数据覆盖新状态、或其他卡片停留在旧订阅的数据上
  useEffect(() => {
    if (!pendingSwitchRef.current || switchSnapshot !== null) return
    pendingSwitchRef.current = false
    onProfileUpdated?.()
    refreshAll().catch(console.error)
  }, [switchSnapshot, onProfileUpdated, refreshAll])

  // 更新当前订阅
  const [updating, setUpdating] = useState(false)

  const onUpdateProfile = useLockFn(async () => {
    if (!current?.uid) return

    setUpdating(true)
    try {
      await mutate(
        () => updateProfile(current.uid!, current.option ?? undefined),
        {
          id: `update-profile:${current.uid}`,
          errorNotice: false,
          // 本地订阅没有远端可拉，后端成功路径静默；这里补一个成功提示避免"点了没反应"
          successNotice: t('home.page.cards.profile.updateSuccess'),
        },
      )
      onProfileUpdated?.()

      // 刷新首页数据
      refreshAll().catch(console.error)
    } catch (err) {
      showNotice.error(err, 3000)
    } finally {
      setUpdating(false)
    }
  })

  // 重新激活：对当前订阅强制重跑一次激活（selectProfile force=true）
  const onReactivate = useCallback(() => {
    if (!current?.uid) return
    pendingSwitchRef.current = true
    selectProfile(current.uid, true, current.uid)
  }, [current])

  // 导航到订阅页面
  const goToProfiles = useCallback(() => {
    Promise.resolve(navigate('/profile')).catch(console.error)
  }, [navigate])

  // 卡片操作区：更新订阅 / 重新激活（纯图标）+ 原有订阅按钮
  const cardAction = useMemo(() => {
    if (!current) return null

    return (
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Button
          size="small"
          variant="contained"
          disabled={updating}
          onClick={onUpdateProfile}
          aria-label={t('home.page.cards.profile.updateSubscription')}
          title={t('home.page.cards.profile.updateSubscription')}
          sx={iconButtonSx}
        >
          <UpdateOutlined
            sx={{
              animation: updating
                ? `${round} 1.5s linear infinite`
                : 'none',
            }}
          />
        </Button>
        <Button
          size="small"
          variant="contained"
          onClick={onReactivate}
          aria-label={t('home.page.cards.profile.reactivate')}
          title={t('home.page.cards.profile.reactivate')}
          sx={iconButtonSx}
        >
          <LocalFireDepartmentRounded />
        </Button>
        <Button
          variant="outlined"
          size="small"
          onClick={goToProfiles}
          endIcon={<StorageOutlined fontSize="small" />}
          sx={{ borderRadius: 1.5 }}
        >
          {t('layout.components.navigation.tabs.profiles')}
        </Button>
      </Box>
    )
  }, [
    current,
    goToProfiles,
    t,
    updating,
    onUpdateProfile,
    onReactivate,
  ])

  return (
    <EnhancedCard
      title={t('home.page.cards.profile.title')}
      icon={<CloudUploadOutlined />}
      iconColor="info"
      action={cardAction}
    >
      {current ? (
        <Stack spacing={2}>
          <Box>
            <Button
              fullWidth
              variant="outlined"
              ref={switcherAnchorRef}
              aria-label={t('home.page.cards.profile.switchProfile')}
              aria-haspopup="listbox"
              aria-expanded={switcherOpen}
              onClick={() => setSwitcherOpen((open) => !open)}
              endIcon={
                <ArrowDropDown
                  sx={{
                    transform: switcherOpen ? 'rotate(180deg)' : undefined,
                  }}
                />
              }
              sx={{
                justifyContent: 'space-between',
                textTransform: 'none',
                borderRadius: 1.5,
                px: 1.5,
              }}
            >
              <Box
                component="span"
                sx={{
                  flex: 1,
                  minWidth: 0,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  textAlign: 'left',
                }}
              >
                {current.name}
              </Box>
            </Button>
            <Popper
              open={switcherOpen}
              anchorEl={switcherAnchorRef.current}
              placement="bottom-start"
              modifiers={switcherModifiers}
              sx={{ zIndex: (theme) => theme.zIndex.modal }}
            >
              <ClickAwayListener onClickAway={() => setSwitcherOpen(false)}>
                <Box
                  sx={{
                    bgcolor: 'background.paper',
                    border: '1px solid',
                    borderColor: 'divider',
                    borderRadius: 1.5,
                    boxShadow: 3,
                    maxHeight: 320,
                    overflow: 'auto',
                  }}
                >
                  <MenuList dense disablePadding>
                    {profileItems.map((item) => {
                      const isCurrent = item.uid === profiles?.current
                      return (
                        <MenuItem
                          key={item.uid}
                          selected={isCurrent}
                          onClick={() => handleSwitch(item.uid)}
                          sx={{ gap: 1 }}
                        >
                          {isCurrent ? (
                            <Check sx={{ fontSize: 16, flexShrink: 0 }} />
                          ) : (
                            <Box sx={{ width: 16, flexShrink: 0 }} />
                          )}
                          <Box
                            component="span"
                            sx={{
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                              maxWidth: 240,
                            }}
                          >
                            {item.name ?? item.uid}
                          </Box>
                        </MenuItem>
                      )
                    })}
                  </MenuList>
                </Box>
              </ClickAwayListener>
            </Popper>
          </Box>
          <ProfileDetails current={current} updating={updating} />
        </Stack>
      ) : (
        <EmptyProfile onClick={goToProfiles} />
      )}
    </EnhancedCard>
  )
}
