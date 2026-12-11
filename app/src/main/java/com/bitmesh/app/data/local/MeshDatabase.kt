package com.bitmesh.app.data.local

import android.content.Context
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase
import kotlinx.coroutines.flow.Flow

@Entity(tableName = "mesh_messages")
data class MessageEntity(
    @PrimaryKey val id: String,
    val packetUuid: String,
    val channel: String,
    val senderId: String,
    val senderHandle: String,
    val text: String,
    val timestampMs: Long,
    val hops: Int,
    val ttlRemaining: Int,
    val transportName: String,
    val isSelf: Boolean,
    val verified: Boolean,
    val encrypted: Boolean,
    val isSystem: Boolean,
    val byteSize: Int,
    val hexDump: String
)

@Entity(tableName = "seen_packets")
data class SeenPacketEntity(
    @PrimaryKey val packetUuid: String,
    val senderId: String,
    val channel: String,
    val firstSeenMs: Long,
    val dropCount: Int
)

@Dao
interface MeshDao {
    @Query("SELECT * FROM mesh_messages ORDER BY timestampMs ASC")
    fun observeAllMessages(): Flow<List<MessageEntity>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertMessage(entity: MessageEntity)

    @Query("DELETE FROM mesh_messages WHERE channel = :channel")
    suspend fun clearChannel(channel: String)

    @Query("SELECT * FROM seen_packets ORDER BY firstSeenMs DESC LIMIT 100")
    fun observeSeenPackets(): Flow<List<SeenPacketEntity>>

    @Query("SELECT * FROM seen_packets WHERE packetUuid = :uuid LIMIT 1")
    suspend fun findSeenPacket(uuid: String): SeenPacketEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertSeenPacket(entity: SeenPacketEntity)
}

@Database(
    entities = [MessageEntity::class, SeenPacketEntity::class],
    version = 1,
    exportSchema = false
)
abstract class MeshDatabase : RoomDatabase() {
    abstract fun meshDao(): MeshDao

    companion object {
        @Volatile
        private var instance: MeshDatabase? = null

        fun getInstance(context: Context): MeshDatabase {
            return instance ?: synchronized(this) {
                instance ?: Room.databaseBuilder(
                    context.applicationContext,
                    MeshDatabase::class.java,
                    "bitmesh_local.db"
                ).build().also { instance = it }
            }
        }
    }
}

class MeshRepository(private val dao: MeshDao) {
    val allMessages: Flow<List<MessageEntity>> = dao.observeAllMessages()
    val seenPackets: Flow<List<SeenPacketEntity>> = dao.observeSeenPackets()

    suspend fun saveMessage(entity: MessageEntity) = dao.insertMessage(entity)

    suspend fun clearChannel(channel: String) = dao.clearChannel(channel)

    /**
     * Records a packet UUID in the persistent Room deduplication table.
     * Returns true if unseen (should be processed/relayed), false if duplicate.
     */
    suspend fun markPacketSeen(uuid: String, senderId: String, channel: String): Boolean {
        val existing = dao.findSeenPacket(uuid)
        return if (existing == null) {
            dao.upsertSeenPacket(
                SeenPacketEntity(
                    packetUuid = uuid,
                    senderId = senderId,
                    channel = channel,
                    firstSeenMs = System.currentTimeMillis(),
                    dropCount = 0
                )
            )
            true
        } else {
            dao.upsertSeenPacket(existing.copy(dropCount = existing.dropCount + 1))
            false
        }
    }

    suspend fun incrementDropCount(uuid: String, senderId: String, channel: String, drops: Int) {
        val existing = dao.findSeenPacket(uuid)
        if (existing != null) {
            dao.upsertSeenPacket(existing.copy(dropCount = existing.dropCount + drops))
        } else {
            dao.upsertSeenPacket(
                SeenPacketEntity(
                    packetUuid = uuid,
                    senderId = senderId,
                    channel = channel,
                    firstSeenMs = System.currentTimeMillis(),
                    dropCount = drops
                )
            )
        }
    }
}
