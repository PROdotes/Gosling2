import sqlite3
from typing import Any, Callable, Dict, List, Mapping, Optional, TypeVar
from src.data.base_repository import BaseRepository
from src.models.domain import Identity, ArtistName
from src.services.logger import logger

T = TypeVar("T")


class IdentityRepository(BaseRepository):
    """
    Pure data fetcher for Artist Identities and their related data.
    No hydration logic - that belongs in the service layer.
    """

    _IDENTITY_COLUMNS = """
        i.IdentityID, i.IdentityType, i.LegalName,
        COALESCE(an.DisplayName, i.LegalName, 'Unknown Artist #' || i.IdentityID) AS DisplayName
    """
    _IDENTITY_JOIN = """LEFT JOIN (
        SELECT OwnerIdentityID, DisplayName
        FROM ArtistNames
        WHERE IsPrimaryName = 1 AND IsDeleted = 0
        GROUP BY OwnerIdentityID
    ) an ON i.IdentityID = an.OwnerIdentityID"""

    _SLIM_COUNT_COLUMNS = """
        (SELECT COUNT(DISTINCT sc.SourceID)
         FROM ArtistNames an2
         JOIN SongCredits sc ON sc.CreditedNameID = an2.NameID
         JOIN MediaSources ms ON sc.SourceID = ms.SourceID
         WHERE an2.OwnerIdentityID = i.IdentityID AND an2.IsDeleted = 0 AND ms.IsDeleted = 0
        ) AS SongCount,
        (SELECT COUNT(DISTINCT ac.AlbumID)
         FROM ArtistNames an3
         JOIN AlbumCredits ac ON ac.CreditedNameID = an3.NameID
         JOIN Albums a ON ac.AlbumID = a.AlbumID
         WHERE an3.OwnerIdentityID = i.IdentityID AND an3.IsDeleted = 0 AND a.IsDeleted = 0
        ) AS AlbumCount
    """

    def get_by_id(
        self, identity_id: int, conn: Optional[sqlite3.Connection] = None
    ) -> Optional[Identity]:
        """Fetch a basic Identity record."""
        logger.debug(f"[IdentityRepository] -> get_by_id(id={identity_id})")
        identities = self.get_by_ids([identity_id], conn=conn)
        if not identities:
            logger.debug(
                f"[IdentityRepository] <- get_by_id(id={identity_id}) NOT_FOUND"
            )
            return None

        identity = identities[0]
        logger.debug(
            f"[IdentityRepository] <- get_by_id(id={identity_id}) '{identity.display_name}'"
        )
        return identity

    def get_by_ids(
        self, identity_ids: List[int], conn: Optional[sqlite3.Connection] = None
    ) -> List[Identity]:
        """Batch-fetch multiple identities by ID."""
        if not identity_ids:
            return []

        logger.debug(f"[IdentityRepository] -> get_by_ids(count={len(identity_ids)})")
        placeholders = ",".join(["?" for _ in identity_ids])
        query = f"""
            SELECT {self._IDENTITY_COLUMNS}
            FROM Identities i
            {self._IDENTITY_JOIN}
            WHERE i.IdentityID IN ({placeholders}) AND i.IsDeleted = 0
        """

        if conn:
            conn.row_factory = sqlite3.Row
            rows = conn.execute(query, identity_ids).fetchall()
            return [self._row_to_identity(row) for row in rows]

        with self._get_connection() as new_conn:
            new_conn.row_factory = sqlite3.Row
            rows = new_conn.execute(query, identity_ids).fetchall()
            identities = [self._row_to_identity(row) for row in rows]
            logger.debug(
                f"[IdentityRepository] <- get_by_ids() found {len(identities)}"
            )
            return identities

    def get_all_identities(
        self, conn: Optional[sqlite3.Connection] = None
    ) -> List[Identity]:
        """Fetch the directory of all identities."""
        logger.debug("[IdentityRepository] -> get_all_identities()")
        query = f"""
            SELECT {self._IDENTITY_COLUMNS}
            FROM Identities i
            {self._IDENTITY_JOIN}
            WHERE i.IsDeleted = 0
            ORDER BY DisplayName COLLATE NOCASE ASC
        """

        if conn:
            conn.row_factory = sqlite3.Row
            rows = conn.execute(query).fetchall()
            return [self._row_to_identity(row) for row in rows]

        with self._get_connection() as new_conn:
            new_conn.row_factory = sqlite3.Row
            rows = new_conn.execute(query).fetchall()
            identities = [self._row_to_identity(row) for row in rows]
            logger.debug(
                f"[IdentityRepository] <- get_all_identities() count={len(identities)}"
            )
            return identities

    def search_identities(
        self,
        query: str,
        conn: Optional[sqlite3.Connection] = None,
        exclude_groups: bool = False,
    ) -> List[Identity]:
        """Find identities whose DisplayName, LegalName, or Alias match the query."""
        logger.debug(f"[IdentityRepository] -> search_identities(q='{query}')")
        fmt_q = f"%{query}%"

        type_filter = " AND i.IdentityType != 'group'" if exclude_groups else ""

        query_sql = f"""
            SELECT DISTINCT {self._IDENTITY_COLUMNS}
            FROM Identities i
            {self._IDENTITY_JOIN}
            WHERE i.IsDeleted = 0{type_filter} AND (i.IdentityID IN (
                SELECT OwnerIdentityID FROM ArtistNames
                WHERE DisplayName_Search LIKE ? AND IsDeleted = 0
            ) OR i.LegalName LIKE ?)
            ORDER BY DisplayName ASC
        """

        if conn:
            conn.row_factory = sqlite3.Row
            rows = conn.execute(query_sql, (fmt_q, fmt_q)).fetchall()
            return [self._row_to_identity(row) for row in rows]

        with self._get_connection() as new_conn:
            new_conn.row_factory = sqlite3.Row
            rows = new_conn.execute(query_sql, (fmt_q, fmt_q)).fetchall()
            result = [self._row_to_identity(row) for row in rows]
            logger.debug(
                f"[IdentityRepository] <- search_identities(q='{query}') count={len(result)}"
            )
            return result

    def get_all_slim(self, conn: Optional[sqlite3.Connection] = None) -> List[dict]:
        """Fast list-view query. Returns dicts for IdentitySlimView with embedded counts."""
        logger.debug("[IdentityRepository] -> get_all_slim()")
        sql = f"""
            SELECT {self._IDENTITY_COLUMNS}, {self._SLIM_COUNT_COLUMNS}
            FROM Identities i
            {self._IDENTITY_JOIN}
            WHERE i.IsDeleted = 0
            ORDER BY DisplayName COLLATE NOCASE ASC
        """
        if conn:
            conn.row_factory = sqlite3.Row
            rows = conn.execute(sql).fetchall()
            return [dict(row) for row in rows]

        with self._get_connection() as new_conn:
            new_conn.row_factory = sqlite3.Row
            rows = new_conn.execute(sql).fetchall()
            result = [dict(row) for row in rows]
            logger.debug(f"[IdentityRepository] <- get_all_slim() count={len(result)}")
            return result

    def search_slim(
        self,
        query: str,
        conn: Optional[sqlite3.Connection] = None,
        exclude_groups: bool = False,
    ) -> List[dict]:
        """Fast list-view search. Matches DisplayName, LegalName, or Alias. Returns dicts with embedded counts."""
        logger.debug(f"[IdentityRepository] -> search_slim(q='{query}')")
        fmt_q = f"%{query}%"
        type_filter = " AND i.IdentityType != 'group'" if exclude_groups else ""
        sql = f"""
            SELECT DISTINCT {self._IDENTITY_COLUMNS}, {self._SLIM_COUNT_COLUMNS}
            FROM Identities i
            {self._IDENTITY_JOIN}
            WHERE i.IsDeleted = 0{type_filter} AND (i.IdentityID IN (
                SELECT OwnerIdentityID FROM ArtistNames
                WHERE DisplayName_Search LIKE ? AND IsDeleted = 0
            ) OR i.LegalName LIKE ?)
            ORDER BY DisplayName ASC
        """
        if conn:
            conn.row_factory = sqlite3.Row
            rows = conn.execute(sql, (fmt_q, fmt_q)).fetchall()
            return [dict(row) for row in rows]

        with self._get_connection() as new_conn:
            new_conn.row_factory = sqlite3.Row
            rows = new_conn.execute(sql, (fmt_q, fmt_q)).fetchall()
            result = [dict(row) for row in rows]
            logger.debug(
                f"[IdentityRepository] <- search_slim(q='{query}') count={len(result)}"
            )
            return result

    def search_artist_names(
        self,
        query: str,
        conn: Optional[sqlite3.Connection] = None,
        exclude_groups: bool = False,
    ) -> List[sqlite3.Row]:
        """Find ArtistNames whose DisplayName matches the query.
        One row per name. Returns (NameID, DisplayName, OwnerIdentityID).
        """
        logger.debug(
            f"[IdentityRepository] -> search_artist_names(q='{query}', exclude_groups={exclude_groups})"
        )
        fmt_q = f"%{query}%"
        type_filter = " AND i.IdentityType != 'group'" if exclude_groups else ""
        query_sql = f"""
            SELECT an.NameID, an.DisplayName, an.OwnerIdentityID
            FROM ArtistNames an
            JOIN Identities i ON an.OwnerIdentityID = i.IdentityID
            WHERE an.IsDeleted = 0 AND i.IsDeleted = 0 AND an.DisplayName_Search LIKE ?{type_filter}
            ORDER BY an.DisplayName ASC
        """

        if conn:
            conn.row_factory = sqlite3.Row
            return conn.execute(query_sql, (fmt_q,)).fetchall()

        with self._get_connection() as new_conn:
            new_conn.row_factory = sqlite3.Row
            rows = new_conn.execute(query_sql, (fmt_q,)).fetchall()
            logger.debug(
                f"[IdentityRepository] <- search_artist_names(q='{query}') count={len(rows)}"
            )
            return rows

    def get_group_ids_for_members(
        self, member_ids: List[int], conn: Optional[sqlite3.Connection] = None
    ) -> List[int]:
        """Batch-fetch GroupIdentityIDs for a list of MemberIdentityIDs."""
        logger.debug(
            f"[IdentityRepository] -> get_group_ids_for_members(count={len(member_ids)})"
        )
        if not member_ids:
            return []

        placeholders = ",".join(["?" for _ in member_ids])
        query = f"SELECT DISTINCT GroupIdentityID FROM GroupMemberships WHERE MemberIdentityID IN ({placeholders})"

        if conn:
            rows = conn.execute(query, member_ids).fetchall()
            return [row[0] for row in rows]

        with self._get_connection() as new_conn:
            rows = new_conn.execute(query, member_ids).fetchall()
            result = [row[0] for row in rows]
            logger.debug(
                f"[IdentityRepository] <- get_group_ids_for_members() count={len(result)}"
            )
            return result

    def _run_batch_query(
        self,
        query: str,
        ids: List[int],
        result: Dict[int, List[T]],
        row_mapper: Callable[[sqlite3.Row], None],
        conn: Optional[sqlite3.Connection] = None,
    ) -> Dict[int, List[T]]:
        """Execute a batch query and map rows into result using row_mapper."""
        if conn:
            conn.row_factory = sqlite3.Row
            for row in conn.execute(query, ids):
                row_mapper(row)
            return result
        with self._get_connection() as new_conn:
            new_conn.row_factory = sqlite3.Row
            for row in new_conn.execute(query, ids):
                row_mapper(row)
            return result

    def get_aliases_batch(
        self,
        identity_ids: List[int],
        conn: Optional[sqlite3.Connection] = None,
    ) -> Dict[int, List[ArtistName]]:
        """Batch-fetch aliases for a list of identities."""
        logger.debug(
            f"[IdentityRepository] -> get_aliases_batch(count={len(identity_ids)})"
        )
        if not identity_ids:
            return {}
        placeholders = ",".join(["?" for _ in identity_ids])
        query = f"SELECT NameID, DisplayName, IsPrimaryName, OwnerIdentityID FROM ArtistNames WHERE OwnerIdentityID IN ({placeholders}) AND IsDeleted = 0"
        result: Dict[int, List[ArtistName]] = {iid: [] for iid in identity_ids}
        return self._run_batch_query(
            query,
            identity_ids,
            result,
            lambda row: result[row["OwnerIdentityID"]].append(
                ArtistName(
                    id=row["NameID"],
                    display_name=row["DisplayName"],
                    is_primary=bool(row["IsPrimaryName"]),
                )
            ),
            conn,
        )

    def get_members_batch(
        self,
        identity_ids: List[int],
        conn: Optional[sqlite3.Connection] = None,
    ) -> Dict[int, List[Identity]]:
        """Batch-fetch members for a list of group identities."""
        logger.debug(
            f"[IdentityRepository] -> get_members_batch(count={len(identity_ids)})"
        )
        if not identity_ids:
            return {}
        placeholders = ",".join(["?" for _ in identity_ids])
        query = f"""
            SELECT gm.GroupIdentityID, i.IdentityID, i.IdentityType, i.LegalName,
                   COALESCE(an.DisplayName, i.LegalName, 'Unknown Artist #' || i.IdentityID) AS DisplayName
            FROM GroupMemberships gm
            JOIN Identities i ON gm.MemberIdentityID = i.IdentityID
            {self._IDENTITY_JOIN}
            WHERE gm.GroupIdentityID IN ({placeholders}) AND i.IsDeleted = 0
        """
        result: Dict[int, List[Identity]] = {iid: [] for iid in identity_ids}
        return self._run_batch_query(
            query,
            identity_ids,
            result,
            lambda row: result[row["GroupIdentityID"]].append(
                self._row_to_identity(row)
            ),
            conn,
        )

    def get_groups_batch(
        self,
        identity_ids: List[int],
        conn: Optional[sqlite3.Connection] = None,
    ) -> Dict[int, List[Identity]]:
        """Batch-fetch groups for a list of person identities."""
        logger.debug(
            f"[IdentityRepository] -> get_groups_batch(count={len(identity_ids)})"
        )
        if not identity_ids:
            return {}
        placeholders = ",".join(["?" for _ in identity_ids])
        query = f"""
            SELECT gm.MemberIdentityID, i.IdentityID, i.IdentityType, i.LegalName,
                   COALESCE(an.DisplayName, i.LegalName, 'Unknown Artist #' || i.IdentityID) AS DisplayName
            FROM GroupMemberships gm
            JOIN Identities i ON gm.GroupIdentityID = i.IdentityID
            {self._IDENTITY_JOIN}
            WHERE gm.MemberIdentityID IN ({placeholders}) AND i.IsDeleted = 0
        """
        result: Dict[int, List[Identity]] = {iid: [] for iid in identity_ids}
        return self._run_batch_query(
            query,
            identity_ids,
            result,
            lambda row: result[row["MemberIdentityID"]].append(
                self._row_to_identity(row)
            ),
            conn,
        )

    def add_alias(
        self,
        identity_id: int,
        display_name: str,
        cursor: sqlite3.Cursor,
        name_id: Optional[int] = None,
        display_name_search: Optional[str] = None,
    ) -> int:
        """Link a name to an identity. ID-First: If name_id is provided, prioritize it.
        display_name_search is the diacritic-stripped lowercase shadow used by the search index;
        only consumed when this call ends up INSERTing a brand-new ArtistNames row."""
        logger.debug(
            f"[IdentityRepository] -> add_alias(id={identity_id}, name='{display_name}', name_id={name_id})"
        )
        display_name = display_name.strip()

        # 1. Collision Check (Truth-First)
        # If name_id is null, the name MUST be truly new OR already belong to this identity.
        if not name_id:
            collision = cursor.execute(
                "SELECT NameID, OwnerIdentityID, IsDeleted FROM ArtistNames WHERE DisplayName = ? COLLATE UTF8_NOCASE",
                (display_name,),
            ).fetchone()

            if collision:
                collision_name_id, collision_owner, collision_deleted = (
                    collision[0],
                    collision[1],
                    bool(collision[2]),
                )
                if collision_owner == identity_id:
                    # Scenario A: Already belongs to this identity (Idempotent)
                    # Reactivate if it was soft-deleted
                    cursor.execute(
                        "UPDATE ArtistNames SET IsDeleted = 0 WHERE NameID = ?",
                        (collision_name_id,),
                    )
                    self._demote_if_duplicate_primary(
                        collision_name_id, identity_id, cursor
                    )
                    return collision_name_id
                elif collision_deleted:
                    # Scenario B: Name exists but is soft-deleted under another identity.
                    # Re-parent the existing row instead of inserting a duplicate.
                    cursor.execute(
                        "UPDATE ArtistNames SET OwnerIdentityID = ?, IsPrimaryName = 0, IsDeleted = 0 WHERE NameID = ?",
                        (identity_id, collision_name_id),
                    )
                    logger.info(
                        f"[IdentityRepository] Reclaimed soft-deleted name '{display_name}' "
                        f"(NameID={collision_name_id}) from identity {collision_owner} → {identity_id}"
                    )
                    return collision_name_id
                else:
                    # Theft/Ambiguity: Blocked
                    logger.error(
                        f"[IdentityRepository] Blocked: '{display_name}' already exists for identity {collision_owner}. Mandatory ID required for re-linking."
                    )
                    raise ValueError(
                        f"Identity collision: '{display_name}' already exists in the database belonging to another identity. You must provide a specific NameID/IdentityID to re-parent this name."
                    )

        # 2. Lookup the record to move/idempotence check
        found_row = None
        if name_id:
            # 2.1 Try NameID (Direct match from search results or specific alias)
            found_row = cursor.execute(
                "SELECT NameID, OwnerIdentityID, IsPrimaryName FROM ArtistNames WHERE NameID = ?",
                (name_id,),
            ).fetchone()

            # 2.2 Fallback: Try IdentityID (Search Picker returns Identity IDs)
            if not found_row:
                found_row = cursor.execute(
                    "SELECT NameID, OwnerIdentityID, IsPrimaryName FROM ArtistNames WHERE OwnerIdentityID = ? AND IsPrimaryName = 1",
                    (name_id,),
                ).fetchone()

        if found_row:
            found_name_id, current_owner, is_primary = (
                found_row[0],
                found_row[1],
                bool(found_row[2]),
            )

            # Scenario A: Already belongs to this identity
            if current_owner == identity_id:
                # Reactivate if it was soft-deleted
                cursor.execute(
                    "UPDATE ArtistNames SET IsDeleted = 0 WHERE NameID = ?",
                    (found_name_id,),
                )
                self._demote_if_duplicate_primary(found_name_id, identity_id, cursor)
                return found_name_id

            # Scenario B: Move a non-primary alias (Safe)
            if not is_primary:
                cursor.execute(
                    "UPDATE ArtistNames SET OwnerIdentityID = ?, IsDeleted = 0 WHERE NameID = ?",
                    (identity_id, found_name_id),
                )
                logger.info(
                    f"[IdentityRepository] Re-parented alias '{display_name}' (ID={found_name_id}) from {current_owner} to {identity_id}"
                )
                return found_name_id

            # Scenario C: Re-parenting a PRIMARY name (Hierarchy check)
            if self._is_parent_identity(current_owner, cursor):
                logger.error(
                    f"[IdentityRepository] Collision: '{display_name}' is primary for {current_owner} which already has other aliases."
                )
                own_aliases = [
                    r[0]
                    for r in cursor.execute(
                        "SELECT DisplayName FROM ArtistNames WHERE OwnerIdentityID = ? AND IsDeleted = 0 AND NameID != ? ORDER BY DisplayName",
                        (current_owner, found_name_id),
                    ).fetchall()
                ]
                raise ValueError(
                    f"{display_name} can't become an alias because it has aliases of its own ({', '.join(own_aliases)}). Remove them from {display_name} first, then try again."
                )

            # Scenario D: Re-parenting primary name of a "Dead" identity (Safe Merge)
            cursor.execute(
                "UPDATE ArtistNames SET OwnerIdentityID = ?, IsPrimaryName = 0, IsDeleted = 0 WHERE NameID = ?",
                (identity_id, found_name_id),
            )
            # Mark old identity as deleted
            cursor.execute(
                "UPDATE Identities SET IsDeleted = 1 WHERE IdentityID = ?",
                (current_owner,),
            )
            logger.info(
                f"[IdentityRepository] Merged identity {current_owner} into {identity_id} by re-parenting primary name '{display_name}'"
            )
            return found_name_id

        # 2. Truly new name (or name_id was provided but not found, which shouldn't happen)
        cursor.execute(
            "INSERT INTO ArtistNames (OwnerIdentityID, DisplayName, DisplayName_Search, IsPrimaryName) VALUES (?, ?, ?, 0)",
            (identity_id, display_name, display_name_search),
        )
        return cursor.lastrowid

    def _demote_if_duplicate_primary(
        self, name_id: int, identity_id: int, cursor: sqlite3.Cursor
    ) -> None:
        """An identity must have at most one live IsPrimaryName=1 row. If reactivating
        name_id (which may carry a stale IsPrimaryName=1 from before it was soft-deleted)
        would create a second live primary for identity_id, demote name_id instead."""
        other_primary = cursor.execute(
            "SELECT NameID FROM ArtistNames WHERE OwnerIdentityID = ? AND IsPrimaryName = 1 AND IsDeleted = 0 AND NameID != ?",
            (identity_id, name_id),
        ).fetchone()
        if other_primary:
            cursor.execute(
                "UPDATE ArtistNames SET IsPrimaryName = 0 WHERE NameID = ?",
                (name_id,),
            )

    def _is_parent_identity(self, identity_id: int, cursor: sqlite3.Cursor) -> bool:
        """Return True if this identity has multiple aliases (is a parent of a tree)."""
        # A solo identity is safe to merge. A parent with multiple aliases is not.
        row = cursor.execute(
            "SELECT COUNT(*) FROM ArtistNames WHERE OwnerIdentityID = ? AND IsDeleted = 0",
            (identity_id,),
        ).fetchone()
        count = row[0] if row else 0
        return count > 1

    def set_type(self, identity_id: int, type_: str, conn: sqlite3.Connection) -> None:
        """Set the IdentityType of an identity. Blocks group→person if members exist."""
        logger.debug(
            f"[IdentityRepository] -> set_type(id={identity_id}, type={type_!r})"
        )
        if type_ not in ("person", "group"):
            raise ValueError(
                f"Invalid identity type: {type_!r}. Must be 'person' or 'group'."
            )
        row = conn.execute(
            "SELECT IdentityType FROM Identities WHERE IdentityID = ? AND IsDeleted = 0",
            (identity_id,),
        ).fetchone()
        if not row:
            raise LookupError(f"Identity {identity_id} not found")
        if row[0] == "group" and type_ == "person":
            member_count = conn.execute(
                "SELECT COUNT(*) FROM GroupMemberships WHERE GroupIdentityID = ?",
                (identity_id,),
            ).fetchone()[0]
            if member_count > 0:
                raise ValueError(
                    f"Cannot convert group to person: identity {identity_id} still has {member_count} member(s). Remove them first."
                )
        conn.execute(
            "UPDATE Identities SET IdentityType = ? WHERE IdentityID = ?",
            (type_, identity_id),
        )

    def add_member(self, group_id: int, member_id: int, cursor: sqlite3.Cursor) -> None:
        """Add a person identity as a member of a group identity."""
        logger.debug(
            f"[IdentityRepository] -> add_member(group={group_id}, member={member_id})"
        )
        if group_id == member_id:
            raise ValueError("An identity cannot be a member of itself.")
        group_row = cursor.execute(
            "SELECT IdentityType FROM Identities WHERE IdentityID = ? AND IsDeleted = 0",
            (group_id,),
        ).fetchone()
        if not group_row:
            raise LookupError(f"Identity {group_id} not found")
        member_row = cursor.execute(
            "SELECT IdentityType FROM Identities WHERE IdentityID = ? AND IsDeleted = 0",
            (member_id,),
        ).fetchone()
        if not member_row:
            raise LookupError(f"Identity {member_id} not found")
        if member_row[0] == "group":
            raise ValueError(
                f"Identity {member_id} is a group and cannot be a member of another group."
            )
        existing = cursor.execute(
            "SELECT 1 FROM GroupMemberships WHERE GroupIdentityID = ? AND MemberIdentityID = ?",
            (group_id, member_id),
        ).fetchone()
        if not existing:
            cursor.execute(
                "INSERT INTO GroupMemberships (GroupIdentityID, MemberIdentityID) VALUES (?, ?)",
                (group_id, member_id),
            )

    def remove_member(
        self, group_id: int, member_id: int, cursor: sqlite3.Cursor
    ) -> None:
        """Remove a member from a group. Noop if not linked."""
        logger.debug(
            f"[IdentityRepository] -> remove_member(group={group_id}, member={member_id})"
        )
        cursor.execute(
            "DELETE FROM GroupMemberships WHERE GroupIdentityID = ? AND MemberIdentityID = ?",
            (group_id, member_id),
        )

    def get_owner_identity_id(
        self, name_id: int, cursor: sqlite3.Cursor
    ) -> Optional[int]:
        """Return the OwnerIdentityID for a given NameID, or None if the name doesn't exist."""
        row = cursor.execute(
            "SELECT OwnerIdentityID FROM ArtistNames WHERE NameID = ?",
            (name_id,),
        ).fetchone()
        return row[0] if row else None

    def delete_alias(self, name_id: int, cursor: sqlite3.Cursor) -> None:
        """Detach an alias from its identity by re-homing it to a new Identity row."""
        logger.debug(f"[IdentityRepository] -> delete_alias(name_id={name_id})")
        row = cursor.execute(
            "SELECT IsPrimaryName, DisplayName FROM ArtistNames WHERE NameID = ?",
            (name_id,),
        ).fetchone()
        if not row:
            return
        if row[0]:
            raise ValueError("Cannot detach the primary name of an identity")

        cursor.execute(
            "INSERT INTO Identities (IdentityType, IsDeleted) VALUES ('person', 0)"
        )
        new_identity_id = cursor.lastrowid
        cursor.execute(
            "UPDATE ArtistNames SET OwnerIdentityID = ?, IsPrimaryName = 1, IsDeleted = 0 WHERE NameID = ?",
            (new_identity_id, name_id),
        )
        logger.info(
            f"[IdentityRepository] Detached name {name_id} ('{row[1]}') → new identity {new_identity_id}"
        )

    def merge_orphan_into(
        self, source_name_id: int, target_name_id: int, cursor: sqlite3.Cursor
    ) -> None:
        """
        Merges a solo (orphan) identity into an existing one.
        Repoints all SongCredits and AlbumCredits from source to target,
        then soft-deletes the source ArtistName and its Identity.
        Guards: source identity must own exactly 1 name.
        """
        logger.info(
            f"[IdentityRepository] -> merge_orphan_into(source={source_name_id}, target={target_name_id})"
        )

        source_row = cursor.execute(
            "SELECT OwnerIdentityID FROM ArtistNames WHERE NameID = ? AND IsDeleted = 0",
            (source_name_id,),
        ).fetchone()
        if not source_row:
            raise LookupError(f"Source name {source_name_id} not found")
        source_identity_id = source_row[0]

        alias_count = cursor.execute(
            "SELECT COUNT(*) FROM ArtistNames WHERE OwnerIdentityID = ? AND IsDeleted = 0",
            (source_identity_id,),
        ).fetchone()[0]
        if alias_count > 1:
            raise ValueError(
                f"Source identity {source_identity_id} is not an orphan — merge aborted"
            )

        # Repoint SongCredits from source → target, dropping duplicates where target already exists on that song+role
        cursor.execute(
            """
            DELETE FROM SongCredits
            WHERE CreditedNameID = ?
              AND EXISTS (
                SELECT 1 FROM SongCredits sc2
                WHERE sc2.SourceID = SongCredits.SourceID
                  AND sc2.CreditedNameID = ?
                  AND sc2.RoleID = SongCredits.RoleID
              )
        """,
            (source_name_id, target_name_id),
        )
        cursor.execute(
            "UPDATE SongCredits SET CreditedNameID = ? WHERE CreditedNameID = ?",
            (target_name_id, source_name_id),
        )

        # Same for AlbumCredits
        cursor.execute(
            """
            DELETE FROM AlbumCredits
            WHERE CreditedNameID = ?
              AND EXISTS (
                SELECT 1 FROM AlbumCredits ac2
                WHERE ac2.AlbumID = AlbumCredits.AlbumID
                  AND ac2.CreditedNameID = ?
                  AND ac2.RoleID = AlbumCredits.RoleID
              )
        """,
            (source_name_id, target_name_id),
        )
        cursor.execute(
            "UPDATE AlbumCredits SET CreditedNameID = ? WHERE CreditedNameID = ?",
            (target_name_id, source_name_id),
        )
        cursor.execute(
            "UPDATE ArtistNames SET IsDeleted = 0 WHERE NameID = ?", (target_name_id,)
        )
        target_identity_row = cursor.execute(
            "SELECT OwnerIdentityID FROM ArtistNames WHERE NameID = ?",
            (target_name_id,),
        ).fetchone()
        if target_identity_row:
            cursor.execute(
                "UPDATE Identities SET IsDeleted = 0 WHERE IdentityID = ?",
                (target_identity_row[0],),
            )
        cursor.execute(
            "UPDATE ArtistNames SET IsDeleted = 1 WHERE NameID = ?", (source_name_id,)
        )
        cursor.execute(
            "UPDATE Identities SET IsDeleted = 1 WHERE IdentityID = ?",
            (source_identity_id,),
        )

        logger.info(
            f"[IdentityRepository] <- merge_orphan_into OK — name {source_name_id} → {target_name_id}"
        )

    def update_legal_name(
        self, identity_id: int, legal_name: Optional[str], conn: sqlite3.Connection
    ) -> None:
        """Update the LegalName field on an Identity. Pass None to clear it."""
        logger.debug(
            f"[IdentityRepository] -> update_legal_name(id={identity_id}, name={legal_name!r})"
        )
        cursor = conn.cursor()
        row = cursor.execute(
            "SELECT IdentityID FROM Identities WHERE IdentityID = ? AND IsDeleted = 0",
            (identity_id,),
        ).fetchone()
        if not row:
            raise LookupError(f"Identity ID {identity_id} not found")
        cursor.execute(
            "UPDATE Identities SET LegalName = ? WHERE IdentityID = ?",
            (legal_name, identity_id),
        )

    def find_identity_by_name(
        self, name: str, conn: Optional[sqlite3.Connection] = None
    ) -> Optional[int]:
        """Return the IdentityID for an exact (case-insensitive) ArtistName match, or None."""
        logger.debug(f"[IdentityRepository] -> find_identity_by_name(name='{name}')")
        query = "SELECT OwnerIdentityID FROM ArtistNames WHERE DisplayName = ? COLLATE UTF8_NOCASE AND IsDeleted = 0"

        if conn:
            row = conn.execute(query, (name,)).fetchone()
            if row:
                return row[0]
            return None

        with self._get_connection() as new_conn:
            row = new_conn.execute(query, (name,)).fetchone()
            if row:
                logger.debug(
                    f"[IdentityRepository] <- find_identity_by_name() found ID={row[0]}"
                )
                return row[0]
            logger.debug("[IdentityRepository] <- find_identity_by_name() NOT_FOUND")
            return None

    def get_unlinked_ids(self, conn: sqlite3.Connection) -> List[int]:
        """Return IDs of all active identities with no active song or album credits via any alias."""
        query = """
            SELECT i.IdentityID FROM Identities i
            WHERE i.IsDeleted = 0
              AND NOT EXISTS (
                SELECT 1 FROM ArtistNames an
                JOIN SongCredits sc ON sc.CreditedNameID = an.NameID
                JOIN MediaSources ms ON sc.SourceID = ms.SourceID
                WHERE an.OwnerIdentityID = i.IdentityID AND an.IsDeleted = 0 AND ms.IsDeleted = 0
              )
              AND NOT EXISTS (
                SELECT 1 FROM ArtistNames an
                JOIN AlbumCredits ac ON ac.CreditedNameID = an.NameID
                JOIN Albums a ON ac.AlbumID = a.AlbumID
                WHERE an.OwnerIdentityID = i.IdentityID AND an.IsDeleted = 0 AND a.IsDeleted = 0
              )
        """
        rows = conn.execute(query).fetchall()
        return [row[0] for row in rows]

    def soft_delete(self, identity_id: int, conn: sqlite3.Connection) -> bool:
        """Soft-delete an Identity and all its ArtistNames. Returns True if the Identity row was updated."""
        logger.debug(f"[IdentityRepository] -> soft_delete(id={identity_id})")
        cursor = conn.cursor()
        cursor.execute(
            "UPDATE Identities SET IsDeleted = 1 WHERE IdentityID = ? AND IsDeleted = 0",
            (identity_id,),
        )
        updated = cursor.rowcount > 0
        if updated:
            cursor.execute(
                "UPDATE ArtistNames SET IsDeleted = 1 WHERE OwnerIdentityID = ? AND IsDeleted = 0",
                (identity_id,),
            )
        logger.debug(
            f"[IdentityRepository] <- soft_delete(id={identity_id}) updated={updated}"
        )
        return updated

    def get_song_ids_by_identity(
        self, identity_id: int, conn: Optional[sqlite3.Connection] = None
    ) -> List[int]:
        """Active songs credited to ANY alias of this identity."""
        logger.debug(
            f"[IdentityRepository] -> get_song_ids_by_identity(id={identity_id})"
        )
        query = """
            SELECT DISTINCT sc.SourceID FROM SongCredits sc
            JOIN ArtistNames an ON sc.CreditedNameID = an.NameID
            JOIN MediaSources ms ON sc.SourceID = ms.SourceID
            WHERE an.OwnerIdentityID = ? AND ms.IsDeleted = 0
        """
        if conn:
            rows = conn.execute(query, (identity_id,)).fetchall()
            return [row[0] for row in rows]

        with self._get_connection() as new_conn:
            rows = new_conn.execute(query, (identity_id,)).fetchall()
            result = [row[0] for row in rows]
            logger.debug(
                f"[IdentityRepository] <- get_song_ids_by_identity() count={len(result)}"
            )
            return result

    def get_album_ids_by_identity(
        self, identity_id: int, conn: Optional[sqlite3.Connection] = None
    ) -> List[int]:
        """Active albums credited to ANY alias of this identity."""
        return self.get_album_ids_by_identities([identity_id], conn=conn)

    def get_album_ids_by_identities(
        self, identity_ids: List[int], conn: Optional[sqlite3.Connection] = None
    ) -> List[int]:
        """Active albums credited to ANY alias of any of the given identities."""
        if not identity_ids:
            return []
        logger.debug(
            f"[IdentityRepository] -> get_album_ids_by_identities(ids={identity_ids})"
        )
        placeholders = ",".join("?" * len(identity_ids))
        query = f"""
            SELECT DISTINCT ac.AlbumID FROM AlbumCredits ac
            JOIN ArtistNames an ON ac.CreditedNameID = an.NameID
            JOIN Albums a ON ac.AlbumID = a.AlbumID
            WHERE an.OwnerIdentityID IN ({placeholders}) AND a.IsDeleted = 0
        """
        if conn:
            rows = conn.execute(query, identity_ids).fetchall()
            return [row[0] for row in rows]

        with self._get_connection() as new_conn:
            rows = new_conn.execute(query, identity_ids).fetchall()
            result = [row[0] for row in rows]
            logger.debug(
                f"[IdentityRepository] <- get_album_ids_by_identities() count={len(result)}"
            )
            return result

    def _row_to_identity(self, row: Mapping[str, Any]) -> Identity:
        return Identity(
            id=row["IdentityID"],
            type=row["IdentityType"],
            display_name=row["DisplayName"],
            legal_name=row["LegalName"],
        )
