import React, { useMemo } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import type { GraphResponseDTO, NoteDTO } from '@note/shared-types';

interface MobileGraphPanelProps {
  graph: GraphResponseDTO;
  searchQuery: string;
  searchResults: NoteDTO[];
  onChangeSearch: (q: string) => void;
  onSelectNote: (noteId: string) => void;
}

/**
 * Mobile Knowledge Graph explorer & Vietnamese Hybrid Search view.
 * Visualizes node hubs, link counts, and neighbor connections cleanly on touch screens.
 */
export function MobileGraphPanel({
  graph,
  searchQuery,
  searchResults,
  onChangeSearch,
  onSelectNote,
}: MobileGraphPanelProps) {
  const neighborMap = useMemo(() => {
    const titleById = new Map(graph.nodes.map((n) => [n.id, n.title]));
    const map = new Map<string, string[]>();
    for (const edge of graph.edges) {
      const srcTitle = titleById.get(edge.source);
      const dstTitle = titleById.get(edge.target);
      if (srcTitle && dstTitle) {
        map.set(edge.source, [...(map.get(edge.source) ?? []), dstTitle]);
        map.set(edge.target, [...(map.get(edge.target) ?? []), srcTitle]);
      }
    }
    return map;
  }, [graph]);

  const sortedNodes = useMemo(
    () => [...graph.nodes].sort((a, b) => b.linkCount - a.linkCount),
    [graph.nodes]
  );

  return (
    <View style={styles.container}>
      <TextInput
        style={styles.searchInput}
        placeholder="Tìm kiếm lai (có dấu / không dấu)..."
        placeholderTextColor="#71717a"
        value={searchQuery}
        onChangeText={onChangeSearch}
      />

      <ScrollView style={styles.scroll}>
        {searchQuery.trim().length > 0 ? (
          <>
            <Text style={styles.heading}>Kết quả Hybrid Search ({searchResults.length})</Text>
            {searchResults.length === 0 ? (
              <Text style={styles.empty}>Không tìm thấy ghi chú phù hợp.</Text>
            ) : (
              searchResults.map((n) => (
                <TouchableOpacity
                  key={n.id}
                  onPress={() => onSelectNote(n.id)}
                  style={styles.card}
                >
                  <Text style={styles.cardTitle}>{n.title}</Text>
                  <Text style={styles.cardBody} numberOfLines={2}>
                    {n.isEncrypted ? '🔒 Ghi chú E2EE' : n.plainText}
                  </Text>
                </TouchableOpacity>
              ))
            )}
          </>
        ) : (
          <>
            <Text style={styles.heading}>
              Knowledge Graph ({graph.nodes.length} nút · {graph.edges.length} liên kết)
            </Text>
            {sortedNodes.map((node) => {
              const neighbors = neighborMap.get(node.id) ?? [];
              return (
                <TouchableOpacity
                  key={node.id}
                  onPress={() => onSelectNote(node.id)}
                  style={styles.card}
                >
                  <View style={styles.nodeHeader}>
                    <Text style={styles.cardTitle}>{node.title}</Text>
                    <Text style={styles.badge}>{node.linkCount} liên kết</Text>
                  </View>
                  {neighbors.length > 0 ? (
                    <Text style={styles.neighbors} numberOfLines={2}>
                      ↔ {neighbors.join(' · ')}
                    </Text>
                  ) : (
                    <Text style={styles.orphan}>Chưa có liên kết (Orphan node)</Text>
                  )}
                </TouchableOpacity>
              );
            })}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, paddingHorizontal: 16, paddingTop: 12 },
  searchInput: {
    backgroundColor: '#18181b',
    borderWidth: 1,
    borderColor: '#27272a',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#e4e4e7',
    fontSize: 14,
    marginBottom: 12,
  },
  scroll: { flex: 1 },
  heading: {
    color: '#a1a1aa',
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    marginBottom: 10,
  },
  empty: { color: '#71717a', textAlign: 'center', marginTop: 28 },
  card: {
    backgroundColor: '#18181b',
    borderWidth: 1,
    borderColor: '#27272a',
    borderRadius: 12,
    padding: 12,
    marginBottom: 10,
  },
  nodeHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
    gap: 8,
  },
  cardTitle: { color: '#e4e4e7', fontWeight: '600', fontSize: 14, flex: 1 },
  badge: {
    color: '#818cf8',
    backgroundColor: 'rgba(99, 102, 241, 0.16)',
    fontSize: 11,
    fontWeight: '600',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  cardBody: { color: '#a1a1aa', fontSize: 12 },
  neighbors: { color: '#818cf8', fontSize: 12 },
  orphan: { color: '#71717a', fontSize: 12, fontStyle: 'italic' },
});
