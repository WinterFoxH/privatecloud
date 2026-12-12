#!/usr/bin/env bash
# ==============================================================================
# PrivateCloud — Bezpieczny skrypt demonstracyjny LVM na urządzeniach loopback
# ==============================================================================
# Cel: Demonstracja dynamicznego rozszerzania wolumenu LVM (PV -> VG -> LV -> ext4)
#      wyłącznie na plikach obrazów .img w izolowanym katalogu tymczasowym.
#      Skrypt NIGDY nie dotyka fizycznych dysków hosta (/dev/sd*, /dev/nvme*, itp.).
#
# Użycie:
#   sudo ./scripts/lvm-loopback-demo.sh setup
#   sudo ./scripts/lvm-loopback-demo.sh extend
#   sudo ./scripts/lvm-loopback-demo.sh status
#   sudo ./scripts/lvm-loopback-demo.sh teardown
#   ./scripts/lvm-loopback-demo.sh --help
# ==============================================================================

set -euo pipefail

DEMO_DIR="${LVM_DEMO_DIR:-/tmp/privatecloud-lvm-demo}"
VG_NAME="${LVM_DEMO_VG:-vg_privatecloud_demo}"
LV_NAME="${LVM_DEMO_LV:-lv_pool_branch}"
IMG_SIZE_MB="${LVM_DEMO_SIZE_MB:-256}"
MOUNT_DIR="${DEMO_DIR}/mnt/lvm-branch"
LV_DEV="/dev/${VG_NAME}/${LV_NAME}"

log()  { printf '[lvm-demo] %s\n' "$*"; }
warn() { printf '[lvm-demo][WARN] %s\n' "$*" >&2; }
die()  { printf '[lvm-demo][ERROR] %s\n' "$*" >&2; exit 1; }

usage() {
  cat <<EOF
PrivateCloud — Bezpieczne demo LVM na plikach loopback (.img)

Użycie:
  $(basename "$0") <polecenie>

Polecenia:
  setup      Tworzy 2 pliki sparse .img, podpina loopback, buduje VG/LV (ext4) i montuje gałąź
  extend     Dodaje kolejny plik sparse .img, rozszerza VG + LV i powiększa ext4 online (resize2fs)
  status     Wyświetla stan plików .img, urządzeń loop, PV/VG/LV oraz zamontowanej gałęzi
  teardown   Odmontowuje gałąź, usuwa LV/VG/PV, odpina wyłącznie zweryfikowane loop i usuwa katalog demo
  --help     Wyświetla tę pomoc

Zmienne środowiskowe (opcjonalne):
  LVM_DEMO_DIR      Katalog roboczy dla plików .img (domyślnie: /tmp/privatecloud-lvm-demo)
  LVM_DEMO_VG       Nazwa Volume Group (domyślnie: vg_privatecloud_demo)
  LVM_DEMO_LV       Nazwa Logical Volume (domyślnie: lv_pool_branch)
  LVM_DEMO_SIZE_MB  Rozmiar pojedynczego pliku .img w MB (domyślnie: 256)

Gwarancje bezpieczeństwa:
  - Skrypt operuje WYŁĄCZNIE na urządzeniach /dev/loop*, których plik bazowy to *.img
    wewnątrz katalogu LVM_DEMO_DIR.
  - Każde urządzenie jest jawnie weryfikowane przed pvcreate/vgcreate/vgextend/pvremove/losetup -d.
  - Fizyczne dyski (/dev/sd*, /dev/nvme*, /dev/vd*, /dev/mmcblk*) są bezwzględnie odrzucane.
EOF
}

validate_demo_dir() {
  [[ -n "${DEMO_DIR}" ]] || die "LVM_DEMO_DIR nie może być pusty"
  case "${DEMO_DIR}" in
    /|/tmp|/var|/dev|/etc|/home|/root|/usr|/mnt|/proc|/sys)
      die "Niebezpieczna ścieżka LVM_DEMO_DIR: '${DEMO_DIR}'. Użyj dedykowanego podkatalogu (np. /tmp/privatecloud-lvm-demo)."
      ;;
  esac
  # Wymuś bezwzględną ścieżkę
  [[ "${DEMO_DIR}" = /* ]] || die "LVM_DEMO_DIR musi być ścieżką bezwzględną: '${DEMO_DIR}'"
}

require_root() {
  if [[ "${EUID}" -ne 0 ]]; then
    die "Polecenie wymaga uprawnień root (uruchom przez: sudo $0 $*)"
  fi
}

require_commands() {
  local missing=()
  local cmd
  for cmd in "$@"; do
    if ! command -v "$cmd" >/dev/null 2>&1; then
      missing+=("$cmd")
    fi
  done
  if (( ${#missing[@]} > 0 )); then
    die "Brak wymaganych narzędzi systemowych: ${missing[*]} (zainstaluj pakiety: lvm2, e2fsprogs, util-linux)"
  fi
}

# Krytyczna walidacja: akceptuje WYŁĄCZNIE /dev/loopN oparty na pliku *.img wewnątrz DEMO_DIR
assert_safe_loop_device() {
  local dev="$1"

  [[ -n "$dev" ]] || die "Pusta nazwa urządzenia"

  # Bezwzględnie odrzuć fizyczne urządzenia blokowe
  case "$dev" in
    /dev/sd*|/dev/nvme*|/dev/hd*|/dev/vd*|/dev/xvd*|/dev/mmcblk*|/dev/md*)
      die "BLOKADA BEZPIECZEŃSTWA: odrzucono fizyczne urządzenie blokowe '${dev}'!"
      ;;
  esac

  if [[ ! "$dev" =~ ^/dev/loop[0-9]+$ ]]; then
    die "BLOKADA BEZPIECZEŃSTWA: urządzenie '${dev}' nie jest urządzeniem loopback (/dev/loopN)"
  fi

  local resolved_demo_dir
  resolved_demo_dir="$(realpath -m "${DEMO_DIR}")"

  local backing
  backing="$(losetup -n -O BACK-FILE "$dev" 2>/dev/null | head -n 1 | tr -d '[:space:]')"
  [[ -n "$backing" ]] || die "BLOKADA BEZPIECZEŃSTWA: brak pliku bazowego dla '${dev}'"

  local resolved_backing
  resolved_backing="$(realpath -m "$backing")"

  if [[ "$resolved_backing" != "${resolved_demo_dir}/"*.img ]]; then
    die "BLOKADA BEZPIECZEŃSTWA: '${dev}' wskazuje na '${resolved_backing}', poza '${resolved_demo_dir}/*.img'!"
  fi
}

list_demo_loop_devices() {
  local resolved_demo_dir
  resolved_demo_dir="$(realpath -m "${DEMO_DIR}")"

  losetup -n -O NAME,BACK-FILE 2>/dev/null | while read -r loop_dev backing_file; do
    [[ -n "$loop_dev" && -n "$backing_file" ]] || continue
    local resolved_backing
    resolved_backing="$(realpath -m "$backing_file")"
    if [[ "$resolved_backing" == "${resolved_demo_dir}/"*.img ]]; then
      printf '%s\n' "$loop_dev"
    fi
  done
}

create_sparse_img() {
  local img_path="$1"
  if [[ -e "$img_path" ]]; then
    die "Plik obrazu już istnieje: ${img_path}"
  fi
  truncate -s "${IMG_SIZE_MB}M" "$img_path"
  log "Utworzono plik sparse ${img_path} (${IMG_SIZE_MB} MB)"
}

attach_img_to_loop() {
  local img_path="$1"
  local loop_dev
  loop_dev="$(losetup --find --show "$img_path")"
  assert_safe_loop_device "$loop_dev"
  printf '%s\n' "$loop_dev"
}

next_disk_image_path() {
  local idx=1
  while [[ -e "${DEMO_DIR}/disk${idx}.img" ]]; do
    idx=$((idx + 1))
  done
  printf '%s/disk%d.img\n' "${DEMO_DIR}" "${idx}"
}

cmd_setup() {
  validate_demo_dir
  require_root setup
  require_commands truncate losetup pvcreate vgcreate lvcreate mkfs.ext4 mount realpath

  if vgs --noheadings "$VG_NAME" >/dev/null 2>&1; then
    die "Grupa wolumenów '${VG_NAME}' już istnieje. Użyj 'extend', 'status' lub najpierw 'teardown'."
  fi

  mkdir -p "${DEMO_DIR}" "${MOUNT_DIR}"

  local img1="${DEMO_DIR}/disk1.img"
  local img2="${DEMO_DIR}/disk2.img"
  create_sparse_img "$img1"
  create_sparse_img "$img2"

  local loop1 loop2
  loop1="$(attach_img_to_loop "$img1")"
  loop2="$(attach_img_to_loop "$img2")"
  log "Podpięto urządzenia loopback: ${loop1} (${img1}), ${loop2} (${img2})"

  assert_safe_loop_device "$loop1"
  assert_safe_loop_device "$loop2"

  pvcreate -f "$loop1" "$loop2"
  vgcreate "$VG_NAME" "$loop1" "$loop2"
  lvcreate -l 100%FREE -n "$LV_NAME" "$VG_NAME"

  mkfs.ext4 -F -L "pc_lvm_branch" "$LV_DEV"
  mount "$LV_DEV" "$MOUNT_DIR"

  log "Gotowe! Wolumen ${LV_DEV} zamontowany w ${MOUNT_DIR}"
  log "Możesz użyć ${MOUNT_DIR} jako gałęzi dyskowej dla MergerFS (np. w DISKS_ROOT)."
  cmd_status
}

cmd_extend() {
  validate_demo_dir
  require_root extend
  require_commands truncate losetup pvcreate vgextend lvextend resize2fs pvs vgs realpath df

  if ! vgs --noheadings "$VG_NAME" >/dev/null 2>&1; then
    die "Grupa wolumenów '${VG_NAME}' nie istnieje. Uruchom najpierw: sudo $0 setup"
  fi

  # Zweryfikuj, że WSZYSTKIE istniejące PV w grupie VG to bezpieczne urządzenia loop z DEMO_DIR
  local existing_pv
  while read -r existing_pv; do
    [[ -n "$existing_pv" ]] || continue
    assert_safe_loop_device "$existing_pv"
  done < <(pvs --noheadings -o pv_name -S "vg_name=${VG_NAME}" 2>/dev/null | awk '{print $1}')

  if mountpoint -q "$MOUNT_DIR" 2>/dev/null; then
    log "Rozmiar przed rozszerzeniem:"
    df -h "$MOUNT_DIR"
  fi

  local next_img
  next_img="$(next_disk_image_path)"
  create_sparse_img "$next_img"

  local new_loop
  new_loop="$(attach_img_to_loop "$next_img")"
  log "Podpięto nowe urządzenie loopback: ${new_loop} (${next_img})"

  assert_safe_loop_device "$new_loop"
  pvcreate -f "$new_loop"
  vgextend "$VG_NAME" "$new_loop"
  lvextend -l +100%FREE "$LV_DEV"
  resize2fs "$LV_DEV"

  log "Rozszerzono wolumen ${LV_DEV} o ${IMG_SIZE_MB} MB (online resize2fs zakończony)."
  if mountpoint -q "$MOUNT_DIR" 2>/dev/null; then
    log "Rozmiar po rozszerzeniu:"
    df -h "$MOUNT_DIR"
  fi
}

cmd_status() {
  validate_demo_dir
  printf '\n=== PrivateCloud LVM Loopback Demo — Status ===\n'
  printf 'Katalog demo : %s\n' "${DEMO_DIR}"
  printf 'VG / LV      : %s / %s (%s)\n' "${VG_NAME}" "${LV_NAME}" "${LV_DEV}"
  printf 'Punkt montażu: %s\n\n' "${MOUNT_DIR}"

  printf -- '-- Pliki obrazów (.img) --\n'
  if [[ -d "${DEMO_DIR}" ]]; then
    ls -lh "${DEMO_DIR}"/*.img 2>/dev/null || printf '(brak plików .img)\n'
  else
    printf '(katalog demo nie istnieje)\n'
  fi

  printf '\n-- Powiązane urządzenia loopback --\n'
  if command -v losetup >/dev/null 2>&1; then
    local found=0
    local dev
    while read -r dev; do
      [[ -n "$dev" ]] || continue
      losetup -l "$dev" 2>/dev/null || true
      found=1
    done < <(list_demo_loop_devices)
    (( found == 1 )) || printf '(brak aktywnych urządzeń loop dla katalogu demo)\n'
  else
    printf '(losetup niedostępny)\n'
  fi

  printf '\n-- LVM (PV / VG / LV) --\n'
  if command -v vgs >/dev/null 2>&1 && vgs --noheadings "$VG_NAME" >/dev/null 2>&1; then
    pvs -S "vg_name=${VG_NAME}" 2>/dev/null || true
    vgs "$VG_NAME" 2>/dev/null || true
    lvs "$VG_NAME" 2>/dev/null || true
  else
    printf '(grupa %s nie istnieje lub brak uprawnień root do odczytu LVM)\n' "${VG_NAME}"
  fi

  printf '\n-- Montowanie i pojemność --\n'
  if command -v mountpoint >/dev/null 2>&1 && mountpoint -q "$MOUNT_DIR" 2>/dev/null; then
    df -h "$MOUNT_DIR"
  else
    printf '(punkt %s nie jest zamontowany)\n' "${MOUNT_DIR}"
  fi
  printf '\n'
}

cmd_teardown() {
  validate_demo_dir
  require_root teardown
  require_commands losetup realpath

  if command -v mountpoint >/dev/null 2>&1 && mountpoint -q "$MOUNT_DIR" 2>/dev/null; then
    log "Odmontowywanie ${MOUNT_DIR}..."
    umount "$MOUNT_DIR"
  fi

  local vg_pvs=()
  if command -v pvs >/dev/null 2>&1 && vgs --noheadings "$VG_NAME" >/dev/null 2>&1; then
    local pv
    while read -r pv; do
      [[ -n "$pv" ]] || continue
      assert_safe_loop_device "$pv"
      vg_pvs+=("$pv")
    done < <(pvs --noheadings -o pv_name -S "vg_name=${VG_NAME}" 2>/dev/null | awk '{print $1}')

    log "Usuwanie LV/VG '${VG_NAME}'..."
    lvchange -an "$LV_DEV" 2>/dev/null || true
    vgremove -f "$VG_NAME"

    for pv in "${vg_pvs[@]}"; do
      assert_safe_loop_device "$pv"
      pvremove -ff -y "$pv" >/dev/null 2>&1 || true
    done
  fi

  local dev
  while read -r dev; do
    [[ -n "$dev" ]] || continue
    assert_safe_loop_device "$dev"
    log "Odpinanie urządzenia loopback ${dev}..."
    losetup -d "$dev"
  done < <(list_demo_loop_devices)

  if [[ -d "${DEMO_DIR}" ]]; then
    log "Usuwanie katalogu roboczego ${DEMO_DIR}..."
    rm -rf "${DEMO_DIR}"
  fi

  log "Sprzątanie zakończone — brak pozostałości LVM/loopback."
}

main() {
  local cmd="${1:-}"
  case "$cmd" in
    setup)    cmd_setup ;;
    extend)   cmd_extend ;;
    status)   cmd_status ;;
    teardown) cmd_teardown ;;
    -h|--help|help|"")
      usage
      ;;
    *)
      warn "Nieznane polecenie: '${cmd}'"
      usage
      exit 1
      ;;
  esac
}

main "$@"
