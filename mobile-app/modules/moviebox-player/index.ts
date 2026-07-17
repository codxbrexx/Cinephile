import { requireNativeViewManager } from 'expo-modules-core';
import * as React from 'react';
import { ViewProps, Platform, View } from 'react-native';

export interface MovieBoxPlayerViewProps extends ViewProps {
  videoUrl?: string;
  headers?: Record<string, string>;
  playRate?: number;
  subtitleUrl?: string;
  isPlaying?: boolean;
  seekTime?: number;
  onTimeUpdate?: (event: { nativeEvent: { currentTime: number; duration: number } }) => void;
  onStatusChange?: (event: { nativeEvent: { status: string; error?: string } }) => void;
}

const NativeView: React.ComponentType<MovieBoxPlayerViewProps> =
  Platform.OS === 'android'
    ? requireNativeViewManager('MovieBoxPlayer')
    : View;

export function MovieBoxPlayerView(props: MovieBoxPlayerViewProps) {
  return React.createElement(NativeView, props);
}

