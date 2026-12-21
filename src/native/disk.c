// APFS stream information and single-file operations. No network or elevated privileges.
// One absolute path per NUL-terminated record. Output has no filenames or file content.
#include <string.h>
#include <errno.h>
#include <sys/clonefile.h>
#include <sys/xattr.h>
#include <sys/acl.h>
#include <copyfile.h>
#include <unistd.h>
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <sys/attr.h>
#include <sys/stat.h>

static int plain(const char *file);
static void inspect(const char *path) {
    struct attrlist attributes = {
        .bitmapcount = ATTR_BIT_MAP_COUNT,
        .commonattr = ATTR_CMN_RETURNED_ATTRS,
        .forkattr = ATTR_CMNEXT_PRIVATESIZE | ATTR_CMNEXT_CLONEID | ATTR_CMNEXT_EXT_FLAGS
    };
    struct __attribute__((packed, aligned(4))) {
        uint32_t length;
        attribute_set_t returned;
        off_t private_size;
        uint64_t clone_id;
        uint64_t flags;
    } data = {0};
    if (*path != '/' || getattrlist(path, &attributes, &data, sizeof(data),
            FSOPT_NOFOLLOW | FSOPT_ATTR_CMN_EXTENDED | FSOPT_PACK_INVAL_ATTRS) ||
        data.length < sizeof(data)) {
        puts("-1 0 0 0");
        return;
    }
    uint32_t valid = data.returned.forkattr;
    printf("%lld %llu %d %d\n",
        (long long)((valid & ATTR_CMNEXT_PRIVATESIZE) ? data.private_size : -1),
        (unsigned long long)((valid & ATTR_CMNEXT_CLONEID) ? data.clone_id : 0),
        !!((valid & ATTR_CMNEXT_EXT_FLAGS) && (data.flags & EF_SHARES_ALL_BLOCKS)), plain(path));
}

// Compaction is restricted to untagged application working files. Never discard
// resource forks, Finder tags, custom ACLs, flags, executable bits, or hard links.
static int plain(const char *file) {
    struct stat st;
    char names[128] = {0};
    if (lstat(file, &st) || !S_ISREG(st.st_mode) || st.st_nlink != 1 ||
        st.st_flags || st.st_uid != getuid() || (st.st_mode & 07111)) return 0;
    ssize_t n = listxattr(file, names, sizeof(names), XATTR_NOFOLLOW);
    if (n && (n != sizeof("com.apple.provenance") || strcmp(names, "com.apple.provenance"))) return 0;
    errno = 0;
    acl_t acl = acl_get_file(file, ACL_TYPE_EXTENDED);
    if (acl) { acl_free(acl); return 0; }
    return errno == ENOENT || errno == 0;
}

// A clone can carry macOS provenance. Never replace an item when this differs.
// No attributes are set, stripped or printed by this check.
static int compatible(const char *a, const char *b) {
    if (!plain(a) || !plain(b)) return 0;
    unsigned char x[256], y[256];
    const char *name = "com.apple.provenance";
    ssize_t m = getxattr(a, name, x, sizeof(x), 0, XATTR_NOFOLLOW);
    int ex = errno;
    ssize_t n = getxattr(b, name, y, sizeof(y), 0, XATTR_NOFOLLOW);
    int ey = errno;
    if (m < 0 || n < 0) return m < 0 && n < 0 && ex == ENOATTR && ey == ENOATTR;
    return m == n && !memcmp(x, y, (size_t)m);
}

int main(int argc, char **argv) {
    if (argc == 4 && argv[2][0] == '/' && argv[3][0] == '/') {
        struct stat st;
        if (lstat(argv[2], &st) || !S_ISREG(st.st_mode)) return EINVAL;
        // Both APIs require a new destination and will not replace a file at that name.
        if (!strcmp(argv[1], "clone")) {
            if (clonefile(argv[2], argv[3], CLONE_NOFOLLOW | CLONE_NOOWNERCOPY)) return errno;
            return 0;
        }
        if (!strcmp(argv[1], "compatible")) return compatible(argv[2], argv[3]) ? 0 : EPERM;
        if (!strcmp(argv[1], "attributes")) {
            if (!compatible(argv[2], argv[3])) return EPERM;
            if (copyfile(argv[2], argv[3], NULL, COPYFILE_STAT | COPYFILE_NOFOLLOW)) return errno;
            return 0;
        }
        if (!strcmp(argv[1], "exchange")) {
            if (!compatible(argv[2], argv[3])) return EPERM;
            return renamex_np(argv[2], argv[3], RENAME_SWAP) ? errno : 0;
        }
        if (!strcmp(argv[1], "move"))
            return renamex_np(argv[2], argv[3], RENAME_EXCL) ? errno : 0;
    }
    if (argc != 1) return EINVAL;
    size_t capacity = 0;
    char *path = NULL;
    while (getdelim(&path, &capacity, 0, stdin) > 0) inspect(path);
    free(path);
    return ferror(stdin) || ferror(stdout);
}
