import { forwardRef, type ComponentProps, type MouseEvent } from 'react';
import { Link as RouterLink, NavLink as RouterNavLink, useNavigate } from 'react-router';
import { canTransition, navigateWithTransition } from '../lib/viewTransition';

type LinkProps = ComponentProps<typeof RouterLink>;
type NavLinkProps = ComponentProps<typeof RouterNavLink>;

function useClick(
  props: Pick<LinkProps, 'to' | 'replace' | 'state' | 'target' | 'reloadDocument' | 'onClick'>,
) {
  const navigate = useNavigate();
  return (e: MouseEvent<HTMLAnchorElement>) => {
    props.onClick?.(e);
    if (e.defaultPrevented || !canTransition()) return;
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if ((props.target && props.target !== '_self') || props.reloadDocument) return;
    e.preventDefault();
    navigateWithTransition(navigate, props.to, {
      ...(props.replace !== undefined && { replace: props.replace }),
      ...(props.state !== undefined && { state: props.state }),
    });
  };
}

/** Link, переходящий по маршруту через View Transitions API (там, где она есть). */
export const Link = forwardRef<HTMLAnchorElement, LinkProps>(function Link(props, ref) {
  const onClick = useClick(props);
  return <RouterLink {...props} ref={ref} onClick={onClick} />;
});

export const NavLink = forwardRef<HTMLAnchorElement, NavLinkProps>(function NavLink(props, ref) {
  const onClick = useClick(props);
  return <RouterNavLink {...props} ref={ref} onClick={onClick} />;
});
