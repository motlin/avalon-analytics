import React, {useState, useEffect, useEffectEvent} from 'react';
import styles from './Toast.module.css';

type ToastType = 'success' | 'error' | 'warning' | 'info';

interface ToastProps
{
	message: string;
	type?: ToastType;
	duration?: number;
	onClose?: () => void;
	visible?: boolean;
	position?: 'top-left' | 'top-center' | 'top-right' | 'bottom-left' | 'bottom-center' | 'bottom-right';
	fullWidth?: boolean;
}

const Toast: React.FC<ToastProps> = ({
	message,
	type = 'info',
	duration = 2000,
	onClose,
	visible = true,
	position = 'top-center',
	fullWidth = true,
}) =>
{
	const [isVisible, setIsVisible] = useState<boolean>(visible);
	const [syncedVisible, setSyncedVisible] = useState<boolean>(visible);
	const [isExiting, setIsExiting] = useState<boolean>(false);

	// Follow the visible prop whenever it changes.
	if (syncedVisible !== visible)
	{
		setSyncedVisible(visible);
		setIsVisible(visible);
		if (visible)
		{
			setIsExiting(false);
		}
	}

	const handleClose = () =>
	{
		setIsExiting(true);
		setTimeout(() =>
		{
			setIsVisible(false);
			onClose?.();
		}, 300);
	};

	const closeAfterDuration = useEffectEvent(handleClose);

	useEffect(() =>
	{
		if (!isVisible || !(duration > 0))
		{
			return undefined;
		}

		const timer = setTimeout(() =>
		{
			closeAfterDuration();
		}, duration);

		return () =>
		{
			clearTimeout(timer);
		};
	}, [isVisible, duration]);

	if (!isVisible && !isExiting)
	{
		return null;
	}

	const toastClasses = [
		styles.toast,
		styles[type],
		styles[position.replace('-', '_')],
		fullWidth ? styles.fullWidth : '',
		isExiting ? styles.exiting : styles.entering,
	]
		.filter(Boolean)
		.join(' ');

	return (
		<div className={toastClasses}>
			<div className={styles.content}>
				<span className={styles.icon}>
					{type === 'success' && '✓'}
					{type === 'error' && '✕'}
					{type === 'warning' && '⚠'}
					{type === 'info' && 'ℹ'}
				</span>
				<span className={styles.message}>{message}</span>
				<button className={styles.closeButton} onClick={handleClose} aria-label="Close notification">
					✕
				</button>
			</div>
		</div>
	);
};

export default Toast;
